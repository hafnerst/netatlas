/**
 * The Hosts… panel of the ruleset editor (TASK-HOSTS): every host the rules name in ONE list (the model's host list, the names
 * only rules write, the model's own objects), with what each still needs, and "Add from the model" under it. The panel holds no
 * hosts: it draws what its host (ui/ruleset-editor.ts) gives and hands every change back as ONE draft step, so it never locks
 * because of unapplied edits, and the editor's Undo, Review changes, Apply and Cancel cover it.
 *
 * What the panel itself keeps is a view: the filter, the search, the open devices, the ticks, a name's typed address and the row
 * being edited. `refresh()` draws again after any change of the draft and keeps the focus where it was (`data-k`).
 * Model text reaches the page only as text nodes.
 */
import { markInvisible } from '../model/doc-tree';
import { RuleHost } from '../model/host-list';
import { el } from './dom';

export type HostRowSource = 'list' | 'rules' | 'model';

/** One name of the unified list. */
export interface HostPanelRow {
  name: string;
  /** the address ('' when none is clear) */
  ip: string;
  description?: string;
  source: HostRowSource;
  /** a name of the rules that Apply cannot write yet: no address, several, or one that is not valid (the reason in words) */
  needs?: string;
  /** an entry or a name the list cannot hold as it is, in words */
  invalid?: string;
  /** the addresses to choose from (a name with several in the rules) */
  choices?: string[];
  /** the other names of the same address, when that is not confirmed as intended */
  shared: string[];
  /** the names this entry keeps as aliases */
  aliases: string[];
  /** not in the model's host list yet: Apply adds it */
  fresh: boolean;
  /** the rules that name it, in every device's rulesets (the draft's stand in for this device's) */
  rules: number;
  /** the rules of the table beside the panel that name it */
  here: number;
}

/** One address with several names that nobody confirmed. */
export interface HostPanelGroup {
  key: string;
  ip: string;
  names: Array<{ name: string; rules: number; source: HostRowSource }>;
}

/** An address of the model that can be added; `listedAs` names the entry that has it already (then it cannot be ticked). */
export interface PanelPick {
  key: string;
  iface: string;
  ip: string;
  /** the name it gets */
  name: string;
  listedAs?: string;
}

/** A device (or the networks, last) with its addresses. */
export interface PanelPickGroup {
  id: string;
  label: string;
  /** the device's type, '' for the networks */
  type: string;
  picks: PanelPick[];
}

export interface HostsPanelHost {
  doc: Document;
  /** why nothing can be changed ('' when it can): the model's lock only, never the draft's edits */
  readOnly(): string;
  rows(): HostPanelRow[];
  groups(): HostPanelGroup[];
  picks(): PanelPickGroup[];
  /** why `next` cannot be an entry in place of `name` (null: a new one), or null */
  problem(name: string | null, next: RuleHost): string | null;
  /** what else a change of `name` to `next` changes, in words ("3 rules here, 6 rules on edge2"), '' for nothing */
  effect(name: string, next: RuleHost): string;
  /** Each of these is one draft step, after which the host calls `refresh()`; the reason when it is refused, else ''. */
  add(hosts: RuleHost[]): string;
  change(name: string, next: RuleHost): string;
  remove(name: string): string;
  useEverywhere(group: HostPanelGroup, name: string): string;
  keepNames(group: HostPanelGroup, main: string): string;
  /** what `useEverywhere` would change, in words */
  useEffect(group: HostPanelGroup, name: string): string;
  /** the hosts Apply adds because the rules name them */
  fromRules(): RuleHost[];
  /** show only the rules that name a host (null: every rule), and which one is shown now */
  filterRules(name: string | null): void;
  filtered(): string | null;
  announce(text: string): void;
}

export type HostFilter = 'all' | 'problems' | 'new' | 'model';

const plural = (n: number, one: string, many = one + 's'): string => `${n} ${n === 1 ? one : many}`;
const lower = (s: string): string => s.toLowerCase();
const SOURCE: { [s in HostRowSource]: string } = { list: 'List', rules: 'Rules', model: 'Model' };
const SOURCE_TITLE: { [s in HostRowSource]: string } = {
  list: 'An entry of the model’s host list',
  rules: 'Only rules name it so far; Apply adds it to the host list when its address is clear',
  model: 'A device, interface or network of the model: read only here',
};
/** how many list rows are drawn at first and added by "Show more" (a list may hold 5,000) */
export const HOST_PAGE = 200;
/** how many devices and how many of their addresses the picker draws at first (a search may match 40,000 ports) */
export const PICK_PAGE = 200;

export const isProblem = (r: HostPanelRow): boolean => !!r.needs || !!r.invalid || r.shared.length > 0;

/** The rows a filter and a search leave: rows of one shared address stay together and come first, then what needs an address. Pure. */
export function shownRows(rows: readonly HostPanelRow[], groups: readonly HostPanelGroup[], filter: HostFilter, search: string): HostPanelRow[] {
  const at = new Map<string, number>();
  groups.forEach((g, k) => g.names.forEach((n) => at.has(n.name) || at.set(n.name, k)));
  const f = lower(search.trim());
  const rank = (r: HostPanelRow): number => (r.shared.length && at.has(r.name) ? (at.get(r.name) as number) : groups.length + (r.needs || r.invalid ? 0 : 1));
  return rows
    .filter((r) => (filter === 'problems' ? isProblem(r) : filter === 'new' ? r.fresh && r.source !== 'model' : filter === 'model' ? r.source === 'model' : true))
    .filter((r) => !f || [r.name, r.ip, r.description || '', ...r.aliases, ...(r.choices || [])].some((x) => lower(x).indexOf(f) >= 0))
    .map((r, k) => ({ r, k, o: rank(r) }))
    .sort((a, b) => a.o - b.o || (lower(a.r.name) < lower(b.r.name) ? -1 : lower(a.r.name) > lower(b.r.name) ? 1 : a.k - b.k))
    .map((x) => x.r);
}

export class HostsPanel {
  readonly body: HTMLElement;
  readonly foot: HTMLElement;
  private filter: HostFilter = 'all';
  private search = '';
  private limit = HOST_PAGE;
  /** the row being edited, with what is typed */
  private editing: { name: string; next: RuleHost } | null = null;
  /** addresses typed for names that need one (kept while the list is drawn again) */
  private typed = new Map<string, string>();
  /** the name chosen per shared address */
  private keep = new Map<string, string>();
  private newHost: RuleHost = { name: '', ip: '' };
  private pickOpen = false;
  private pickSearch = '';
  private pickLimit = PICK_PAGE;
  private openDevices = new Set<string>();
  /** devices folded while a search opens them */
  private foldedInSearch = new Set<string>();
  private ticks = new Set<string>();
  private readonly msg: HTMLElement;
  private readonly tools: HTMLElement;
  private readonly list: HTMLElement;
  private readonly picker: HTMLDetailsElement;
  private readonly pickSummary: HTMLElement;
  private readonly pickList: HTMLElement;

  constructor(private readonly h: HostsPanelHost) {
    const d = h.doc;
    this.msg = el(d, 'p', { class: 'rs-hl-msg', role: 'status' });
    this.tools = el(d, 'div', { class: 'rs-hp-tools' });
    this.list = el(d, 'div', { class: 'rs-hp-list' });
    this.pickSummary = el(d, 'summary', { class: 'rs-hp-sum', 'data-k': 'pick' });
    const find = this.input('Find a device, interface or address', '', '200', 'Find a device, interface or address…', 'pick-find', 'search');
    find.classList.add('rs-search', 'rs-hl-find');
    find.addEventListener('input', () => {
      this.pickSearch = find.value;
      this.pickLimit = PICK_PAGE;
      this.foldedInSearch.clear();
      this.drawPicks();
    });
    this.pickList = el(d, 'div', { class: 'rs-hp-devs', role: 'group', 'aria-label': 'Devices and addresses' });
    this.picker = el(d, 'details', { class: 'rs-hp-pick' }, [this.pickSummary, find, this.pickList]) as HTMLDetailsElement;
    this.picker.addEventListener('toggle', () => {
      this.pickOpen = this.picker.open;
      this.drawPicks();
    });
    this.body = el(d, 'div', { class: 'rs-hostlist' }, [this.msg, this.tools, this.list, this.picker]);
    this.foot = el(d, 'div', { class: 'rs-hp-foot' });
    this.drawTools();
    this.refresh();
  }

  /** Draw what the draft holds now; the focus stays on the control it was on. */
  refresh(): void {
    const a = this.h.doc.activeElement as HTMLElement | null;
    const k = a && (this.body.contains(a) || this.foot.contains(a)) ? a.getAttribute('data-k') : null;
    this.drawList();
    this.drawPicks();
    if (k) this.focusOn(k);
  }

  /** Show the group of a shared address ("Choose a name for 10.1.30.10…" of a cell's menu). */
  showAddress(key: string): void {
    this.reset('problems');
    const g = this.h.groups().find((x) => x.key === key);
    if (g) this.focusOn(`keep:${g.key}:${this.kept(g)}`);
  }

  /** Show a name that needs an address, on its field. */
  showName(name: string): void {
    this.reset('all');
    this.focusOn('need:' + name);
  }

  private reset(filter: HostFilter): void {
    this.filter = filter;
    this.search = '';
    this.limit = HOST_PAGE;
    this.drawTools();
    // (a list longer than one page: what is asked for may stand further down)
    if (filter === 'problems') this.limit = Infinity;
    this.drawList();
  }

  /** Esc: ends the row's edit first; whether it did. */
  escape(): boolean {
    if (!this.editing) return false;
    const n = this.editing.name;
    this.editing = null;
    this.drawList();
    this.focusOn('edit:' + n);
    return true;
  }

  private focusOn(k: string): void {
    for (const box of [this.body, this.foot])
      for (const e of Array.from(box.querySelectorAll('[data-k]')) as HTMLElement[])
        if (e.getAttribute('data-k') === k) {
          e.focus();
          return;
        }
  }

  private say(text: string): void {
    this.msg.textContent = text;
    this.msg.classList.toggle('rs-hl-ro', !!text);
  }

  /** A name as shown: isolated, so its writing direction moves nothing beside it, and an invisible character as a mark. */
  private nameOf(name: string): HTMLElement {
    return el(this.h.doc, 'span', { class: 'mono rs-iso' }, [markInvisible(name)]);
  }

  /** Several names, each isolated. */
  private namesOf(names: readonly string[]): Node[] {
    const out: Node[] = [];
    names.forEach((n, i) => out.push(...(i ? [this.h.doc.createTextNode(', ')] : []), this.nameOf(n)));
    return out;
  }

  /** What a refused step says (the list is drawn again first, as after any step). */
  private done(refused: string): boolean {
    if (refused) this.say(refused);
    return !refused;
  }

  private btn(text: string, k: string, run: () => void, cls = '', attrs: { [a: string]: string | null } = {}): HTMLButtonElement {
    const b = el(this.h.doc, 'button', { type: 'button', class: ('mini ' + cls).trim(), 'data-k': k, ...attrs }, [text]) as HTMLButtonElement;
    b.addEventListener('click', run);
    return b;
  }

  private input(label: string, value: string, max: string, ph: string, k: string, type = 'text'): HTMLInputElement {
    const f = el(this.h.doc, 'input', { type, maxlength: max, 'aria-label': label, placeholder: ph || null, autocomplete: 'off', spellcheck: 'false', 'data-k': k }) as HTMLInputElement;
    f.value = value;
    return f;
  }

  // ------------------------------------------------------------ the list

  private drawTools(): void {
    const d = this.h.doc;
    this.tools.textContent = '';
    const find = this.input('Find a host', this.search, '200', 'Find a name or address…', 'find', 'search');
    find.classList.add('rs-search', 'rs-hl-find');
    find.addEventListener('input', () => {
      this.search = find.value;
      this.limit = HOST_PAGE;
      this.drawList();
    });
    const set = el(d, 'div', { class: 'rs-hp-filters', role: 'group', 'aria-label': 'Which hosts' });
    for (const [id, title] of [['all', 'Every host'], ['problems', 'Hosts that share an address or need one'], ['new', 'Hosts that Apply adds to the host list'], ['model', 'Devices, interfaces and networks that the rules name']] as Array<[HostFilter, string]>)
      set.appendChild(
        this.btn('', 'filter:' + id, () => {
          this.filter = id;
          this.limit = HOST_PAGE;
          this.drawList();
        }, 'rs-preset', { 'data-host-filter': id, title }),
      );
    this.tools.appendChild(set);
    this.tools.appendChild(find);
  }

  private drawList(): void {
    const d = this.h.doc;
    const ro = this.h.readOnly();
    const rows = this.h.rows();
    const groups = this.h.groups();
    if (this.editing && !rows.some((r) => this.editing && r.name === this.editing.name && r.source === 'list')) this.editing = null;
    this.say(ro ? `Read only: ${ro}` : '');
    const n = { all: rows.length, problems: rows.filter(isProblem).length, new: rows.filter((r) => r.fresh && r.source !== 'model').length, model: rows.filter((r) => r.source === 'model').length };
    const label = { all: 'All', problems: 'Problems', new: 'New', model: 'Model objects' };
    for (const b of Array.from(this.tools.querySelectorAll('[data-host-filter]')) as HTMLElement[]) {
      const id = b.getAttribute('data-host-filter') as HostFilter;
      b.textContent = `${label[id]} (${n[id]})`;
      b.setAttribute('aria-pressed', id === this.filter ? 'true' : 'false');
    }
    this.list.textContent = '';
    const only = this.h.filtered();
    if (only !== null)
      this.list.appendChild(el(d, 'div', { class: 'rs-hp-only' }, [el(d, 'span', {}, ['The table shows only the rules that name ', el(d, 'strong', {}, [this.nameOf(only)]), '. ']), this.btn('Show all rules', 'allrules', () => {
        this.h.filterRules(null);
        this.refresh();
        this.focusOn('host:' + only);
      })]));
    const fromRules = ro ? [] : this.h.fromRules();
    if (fromRules.length) this.list.appendChild(el(d, 'div', { class: 'rs-hp-rules help' }, [`Apply adds ${plural(fromRules.length, 'host')} from the rules to the host list. `, this.btn('Add to the draft now', 'collect', () => {
      if (this.done(this.h.add(this.h.fromRules()))) this.focusOn('filter:all');
    }, '', { 'data-act': 'rs-hp-collect', title: 'Without another edit there is nothing to apply: this makes adding them an edit of its own' })]));
    const table = el(d, 'table', { class: 'rs-hl-table' }, [el(d, 'thead', {}, [el(d, 'tr', {}, ['Name', 'Address', 'Source', 'State', 'Used by', ''].map((x) => el(d, 'th', { scope: 'col', 'aria-label': x ? null : 'Actions' }, [x])))])]);
    const shown = shownRows(rows, groups, this.filter, this.search);
    let tb: HTMLElement | null = null;
    let open: HostPanelGroup | null = null;
    const end = (): void => {
      if (open && tb) tb.appendChild(this.choiceRow(open, ro));
      open = null;
    };
    for (const r of shown.slice(0, this.limit)) {
      const g: HostPanelGroup | null = r.shared.length ? groups.find((x) => x.names.some((y) => y.name === r.name)) || null : null;
      if (!tb || g !== open) {
        end();
        open = g;
        tb = table.appendChild(el(d, 'tbody', g ? { class: 'rs-hp-shared', 'data-shared': g.ip } : {}));
      }
      tb.appendChild(this.editing && this.editing.name === r.name && r.source === 'list' ? this.editRow(r) : this.viewRow(r, ro));
    }
    end();
    if (!shown.length) table.appendChild(el(d, 'tbody', {}, [el(d, 'tr', {}, [el(d, 'td', { colspan: '6', class: 'help' }, [rows.length ? 'No host matches.' : 'No hosts yet: name one in a rule, type one below, or add them from the model.'])])]));
    if (!ro) table.appendChild(this.addRow());
    this.list.appendChild(el(d, 'div', { class: 'rs-hl-scroll' }, [table]));
    if (shown.length > this.limit) this.list.appendChild(this.btn(`Show ${Math.min(HOST_PAGE, shown.length - this.limit)} more of ${shown.length}`, 'more', () => {
      this.limit += HOST_PAGE;
      this.drawList();
      this.focusOn('more');
    }));
  }

  private viewRow(r: HostPanelRow, ro: string): HTMLElement {
    const d = this.h.doc;
    const on = this.h.filtered() === r.name;
    const name = this.btn('', 'host:' + r.name, () => {
      this.h.filterRules(on ? null : r.name);
      this.refresh();
    }, 'ref mono rs-hp-name', { 'aria-pressed': on ? 'true' : 'false', title: on ? 'Show all rules again' : `Show only the rules that name ${markInvisible(r.name)}` });
    name.appendChild(this.nameOf(r.name));
    const address = el(d, 'td', { class: 'mono rs-hl-ip' });
    if (r.needs && !r.invalid && !ro) address.appendChild(this.addressField(r));
    else address.appendChild(d.createTextNode(r.ip || '—'));
    const acts = el(d, 'td', { class: 'rs-hl-acts' });
    if (r.source === 'list' && !ro) {
      acts.appendChild(this.btn('Edit', 'edit:' + r.name, () => {
        this.editing = { name: r.name, next: { name: r.name, ip: r.ip, description: r.description || '' } };
        this.drawList();
        this.focusOn('edit-name');
      }, '', { 'data-act': 'rs-hl-edit', 'aria-label': `Edit ${r.name}` }));
      const del = this.btn('Delete', 'del:' + r.name, () => {
        if (r.rules) return this.h.announce(`${plural(r.rules, 'rule')} name ${r.name}: it stays in the list while they do`);
        if (this.done(this.h.remove(r.name))) this.focusOn('find');
      }, 'danger', { 'data-act': 'rs-hl-delete', 'aria-label': `Delete ${r.name} from the list` });
      if (r.rules) {
        // (a host that rules name is always in the list, so removing the entry alone would only bring it back at Apply)
        del.setAttribute('aria-disabled', 'true');
        del.title = `${plural(r.rules, 'rule')} name it: a host that rules name stays in the list`;
      }
      acts.appendChild(del);
    }
    return el(d, 'tr', { 'data-host': r.name, 'data-source': r.source, class: on ? 'rs-hp-on' : null }, [
      el(d, 'td', { class: 'rs-hl-name' }, [name, r.description ? el(d, 'div', { class: 'rs-hl-desc' }, [r.description]) : null]),
      address,
      el(d, 'td', { title: SOURCE_TITLE[r.source] }, [SOURCE[r.source]]),
      this.stateCell(r),
      el(d, 'td', { class: 'rs-hl-uses' }, [r.rules ? plural(r.rules, 'rule') : 'not used', r.rules > r.here ? el(d, 'div', { class: 'muted' }, [r.here ? `${r.here} here` : 'other tables']) : null]),
      acts,
    ]);
  }

  private stateCell(r: HostPanelRow): HTMLElement {
    const d = this.h.doc;
    const parts: Array<Array<Node | string>> = [];
    if (r.shared.length) parts.push(['same address as ', ...this.namesOf(r.shared)]);
    if (r.needs) parts.push(['needs an address']);
    if (r.invalid) parts.push([markInvisible(r.invalid)]);
    const warn = parts.length > 0;
    if (r.aliases.length) parts.push(['kept with ', ...this.namesOf(r.aliases)]);
    if (!parts.length) parts.push([r.fresh && r.source === 'rules' ? 'OK: added at Apply' : 'OK']);
    return el(d, 'td', { class: 'rs-hp-state' + (warn ? ' rs-hp-warn' : ''), 'data-state': r.shared.length ? 'shared' : r.needs ? 'needs' : r.invalid ? 'invalid' : r.aliases.length ? 'aliases' : 'ok', title: r.needs || r.invalid || null }, [warn ? el(d, 'span', { 'aria-hidden': 'true' }, ['⚠ ']) : null, ...parts.flatMap((p, i) => (i ? [' · ', ...p] : p))]);
  }

  /** The address of a name that has none, or several: a field, or the ones the rules write to choose from. */
  private addressField(r: HostPanelRow): HTMLElement {
    const d = this.h.doc;
    const take = (ip: string): void => {
      const next = { name: r.name, ip: ip.trim() };
      const bad = this.h.problem(null, next);
      if (bad) {
        this.typed.set(r.name, ip);
        return this.say(bad);
      }
      this.typed.delete(r.name);
      if (this.done(this.h.add([next]))) this.focusOn('host:' + r.name);
    };
    if (r.choices && r.choices.length > 1) {
      const s = el(d, 'select', { 'aria-label': `Address of ${r.name}`, 'data-k': 'need:' + r.name, 'data-need': r.name }, [el(d, 'option', { value: '' }, ['choose…']), ...r.choices.map((c) => el(d, 'option', { value: c }, [c]))]) as HTMLSelectElement;
      // (a keyboard steps through a select's options with a change event each: only the button takes one)
      return el(d, 'span', { class: 'rs-hp-need' }, [s, this.btn('Set', 'set:' + r.name, () => (s.value ? take(s.value) : this.say(`Choose the address of ${r.name} first`)), '', { 'aria-label': `Set the address of ${r.name}`, 'data-act': 'rs-hp-set' })]);
    }
    const f = this.input(`Address of ${r.name}`, this.typed.get(r.name) || '', '64', 'address or prefix', 'need:' + r.name);
    f.setAttribute('data-need', r.name);
    f.addEventListener('input', () => this.typed.set(r.name, f.value));
    f.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      take(f.value);
    });
    return el(d, 'span', { class: 'rs-hp-need' }, [f, this.btn('Set', 'set:' + r.name, () => take(f.value), '', { 'aria-label': `Set the address of ${r.name}`, 'data-act': 'rs-hp-set' })]);
  }

  private kept(g: HostPanelGroup): string {
    const k = this.keep.get(g.key);
    if (k && g.names.some((n) => n.name === k)) return k;
    return g.names.slice().sort((a, b) => b.rules - a.rules)[0].name;
  }

  /** Under the rows of one shared address: which name to use everywhere, or keep them all. */
  private choiceRow(g: HostPanelGroup, ro: string): HTMLElement {
    const d = this.h.doc;
    const box = el(d, 'div', { class: 'rs-hp-choice', role: 'radiogroup', 'aria-label': `The name of ${g.ip}` });
    const cur = this.kept(g);
    g.names.forEach((n, i) => {
      const id = `rs-hp-keep-${g.key.replace(/[^A-Za-z0-9]/g, '-')}-${i}`;
      const r = el(d, 'input', { type: 'radio', id, name: 'rs-hp-keep-' + g.key, 'data-k': `keep:${g.key}:${n.name}`, ...(ro ? { disabled: '' } : {}) }) as HTMLInputElement;
      r.checked = n.name === cur;
      r.addEventListener('change', () => {
        this.keep.set(g.key, n.name);
        this.refresh();
      });
      box.appendChild(el(d, 'label', { class: 'rs-chk', for: id }, [r, ' ', this.nameOf(n.name), ` — ${plural(n.rules, 'rule')}`]));
    });
    const kids: Array<Node | null> = [el(d, 'div', { class: 'help' }, [`${g.ip} has ${g.names.length} names. Use one, or keep them if that is intended.`]), box];
    if (!ro) {
      const what = this.h.useEffect(g, cur);
      if (what) kids.push(el(d, 'div', { class: 'help rs-hp-effect' }, [`Use ${markInvisible(cur)} everywhere changes ${what}.`]));
      // an alias is written on a host entry: a model object has none, so another of the names carries it
      const main = g.names.find((n) => n.name === cur && n.source !== 'model') || g.names.find((n) => n.source !== 'model');
      kids.push(
        el(d, 'div', { class: 'rs-form' }, [
          this.btn(`Use ${markInvisible(cur)} everywhere`, 'use:' + g.key, () => {
            if (this.done(this.h.useEverywhere(g, cur))) this.focusOn('host:' + cur);
          }, 'primary', { 'data-act': 'rs-hp-use', title: 'Rename the other names in every device’s rules, and remove their list entries' }),
          main
            ? this.btn(g.names.length === 2 ? 'Keep both names' : 'Keep all names', 'both:' + g.key, () => {
                if (this.done(this.h.keepNames(g, main.name))) this.focusOn('host:' + main.name);
              }, '', { 'data-act': 'rs-hp-both', title: `The names are intended: the others are written as aliases of ${main.name}` })
            : null,
        ]),
      );
    }
    return el(d, 'tr', { class: 'rs-hp-choose' }, [el(d, 'td', { colspan: '6' }, kids)]);
  }

  private editRow(r: HostPanelRow): HTMLElement {
    const d = this.h.doc;
    const e = this.editing as { name: string; next: RuleHost };
    const name = this.input(`Name of ${r.name}`, e.next.name, '64', '', 'edit-name');
    const ip = this.input(`Address of ${r.name}`, e.next.ip, '64', '', 'edit-ip');
    const desc = this.input(`Description of ${r.name}`, e.next.description || '', '500', 'description (optional)', 'edit-desc');
    name.classList.add('mono');
    ip.classList.add('mono');
    const effect = el(d, 'div', { class: 'help rs-hp-effect', role: 'status' });
    const read = (): RuleHost => {
      const description = desc.value.trim();
      return { name: name.value.trim(), ip: ip.value.trim(), ...(description ? { description } : {}) };
    };
    const typed = (): void => {
      e.next = { name: name.value, ip: ip.value, description: desc.value };
      const n = read();
      const bad = this.h.problem(r.name, n);
      const what = bad ? '' : this.h.effect(r.name, n);
      effect.textContent = bad || (what ? `Also changes ${what}` : '');
      effect.classList.toggle('rs-hp-warn', !!bad);
    };
    const save = (): void => {
      const n = read();
      const bad = this.h.problem(r.name, n);
      if (bad) return this.say(bad);
      const was = this.editing;
      this.editing = null;
      const refused = this.h.change(r.name, n);
      if (refused) this.editing = was;
      this.refresh();
      if (this.done(refused)) this.focusOn('host:' + n.name);
    };
    for (const f of [name, ip, desc]) {
      f.addEventListener('input', typed);
      f.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') {
          ev.preventDefault();
          save();
        }
      });
    }
    typed();
    return el(d, 'tr', { 'data-host': r.name, class: 'rs-hl-editing' }, [
      el(d, 'td', {}, [name]),
      el(d, 'td', {}, [ip]),
      el(d, 'td', { colspan: '3' }, [desc, effect]),
      el(d, 'td', { class: 'rs-hl-acts' }, [this.btn('Save', 'save', save, 'primary', { 'data-act': 'rs-hl-save' }), this.btn('Cancel', 'cancel', () => void this.escape())]),
    ]);
  }

  /** The last row: a new host typed under the columns it fills. */
  private addRow(): HTMLElement {
    const d = this.h.doc;
    const name = this.input('Name of the new host', this.newHost.name, '64', 'name, e.g. WEB01', 'new-name');
    const ip = this.input('Address of the new host', this.newHost.ip, '64', 'address or prefix', 'new-ip');
    const desc = this.input('Description of the new host', this.newHost.description || '', '500', 'description (optional)', 'new-desc');
    name.classList.add('mono');
    ip.classList.add('mono');
    const add = (): void => {
      const description = desc.value.trim();
      const n: RuleHost = { name: name.value.trim(), ip: ip.value.trim(), ...(description ? { description } : {}) };
      const bad = this.h.problem(null, n);
      if (bad) return this.say(bad);
      const was = this.newHost;
      this.newHost = { name: '', ip: '' };
      const refused = this.h.add([n]);
      if (refused) this.newHost = was;
      this.refresh();
      this.done(refused);
      this.focusOn('new-name');
    };
    for (const f of [name, ip, desc]) {
      f.addEventListener('input', () => (this.newHost = { name: name.value, ip: ip.value, description: desc.value }));
      f.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          add();
        }
      });
    }
    return el(d, 'tfoot', {}, [el(d, 'tr', { class: 'rs-hl-add' }, [el(d, 'td', {}, [name]), el(d, 'td', {}, [ip]), el(d, 'td', { colspan: '3' }, [desc]), el(d, 'td', { class: 'rs-hl-acts' }, [this.btn('Add host', 'new-add', add, '', { 'data-act': 'rs-hl-addone' })])])]);
  }

  // ------------------------------------------------------------ add from the model

  private drawPicks(): void {
    const d = this.h.doc;
    const ro = this.h.readOnly();
    const groups = this.h.picks();
    const devices = groups.filter((g) => g.type !== '').length;
    this.picker.hidden = !groups.length || !!ro;
    this.pickSummary.textContent = `Add from the model (${plural(devices, 'device')})`;
    // a tick whose address the list has by now is gone
    const free = new Map<string, PanelPick>();
    for (const g of groups) for (const p of g.picks) if (p.listedAs === undefined) free.set(p.key, p);
    for (const k of Array.from(this.ticks)) if (!free.has(k)) this.ticks.delete(k);
    this.pickList.textContent = '';
    if (this.pickOpen) {
      const f = lower(this.pickSearch.trim());
      let lines = 0;
      let drawn = 0;
      let left = 0;
      for (const g of groups) {
        const own = !!f && lower(g.label + ' ' + g.type).indexOf(f) >= 0;
        const hits = f ? new Set(g.picks.filter((p) => lower(`${p.iface} ${p.ip} ${p.name}`).indexOf(f) >= 0).map((p) => p.key)) : new Set<string>();
        if (f && !own && !hits.size) continue;
        if (lines >= this.pickLimit || drawn >= this.pickLimit) {
          left++;
          continue;
        }
        lines++;
        // a search opens the devices with a matching address; what the person opened stays open
        const open = this.openDevices.has(g.id) || (hits.size > 0 && !this.foldedInSearch.has(g.id));
        this.pickList.appendChild(this.device(g, hits, open, this.pickLimit - drawn));
        if (open) drawn += g.picks.length;
      }
      if (left || drawn > this.pickLimit)
        this.pickList.appendChild(el(d, 'div', { class: 'rs-hp-morepicks' }, [left ? `${plural(left, 'more device')} not shown: narrow the search, or ` : 'Not every address is shown: narrow the search, or ', this.btn('Show more', 'pick-more', () => {
          this.pickLimit += PICK_PAGE;
          this.drawPicks();
          this.focusOn('pick-more');
        })]));
      if (!lines) this.pickList.appendChild(el(d, 'p', { class: 'muted' }, ['Nothing matches.']));
    }
    this.drawFoot();
  }

  private device(g: PanelPickGroup, hits: ReadonlySet<string>, open: boolean, room: number): HTMLElement {
    const d = this.h.doc;
    const free = g.picks.filter((p) => p.listedAs === undefined);
    const ticked = free.filter((p) => this.ticks.has(p.key)).length;
    const head = this.btn('', 'dev:' + g.id, () => {
      if (open) {
        this.openDevices.delete(g.id);
        this.foldedInSearch.add(g.id);
      } else {
        this.openDevices.add(g.id);
        this.foldedInSearch.delete(g.id);
      }
      this.drawPicks();
      this.focusOn('dev:' + g.id);
    }, 'rs-hp-dev', { 'data-pick-device': g.id, 'aria-expanded': open ? 'true' : 'false' });
    head.appendChild(el(d, 'span', { class: 'rs-hp-tri', 'aria-hidden': 'true' }, [open ? '▾' : '▸']));
    head.appendChild(el(d, 'span', { class: 'rs-hp-devname' }, [markInvisible(g.label), ' ']));
    head.appendChild(el(d, 'span', { class: 'muted' }, [`${g.type ? g.type + ' ' : ''}`]));
    head.appendChild(el(d, 'span', { class: 'muted' }, [plural(g.picks.length, 'address', 'addresses') + (ticked ? ` · ${ticked} ticked` : '')]));
    const line = el(d, 'div', { class: 'rs-hp-devline' }, [
      head,
      free.length
        ? this.btn('Add all', 'all:' + g.id, () => {
            if (this.done(this.h.add(free.map((p) => ({ name: p.name, ip: p.ip }))))) this.focusOn('dev:' + g.id);
          }, '', { 'data-act': 'rs-hp-addall', 'aria-label': `Add all addresses of ${g.label}` })
        : el(d, 'span', { class: 'muted' }, ['all listed']),
    ]);
    const box = el(d, 'div', { class: 'rs-hp-device' }, [line]);
    if (!open) return box;
    const ul = el(d, 'ul', { class: 'rs-hp-picks', 'aria-label': g.label });
    for (const p of g.picks.slice(0, room)) {
      const cells = [el(d, 'span', { class: 'mono' }, [markInvisible(p.iface || 'address')]), el(d, 'span', { class: 'mono' }, [p.ip])];
      if (p.listedAs !== undefined) {
        ul.appendChild(el(d, 'li', { class: 'rs-hp-listed' }, [el(d, 'span', {}), ...cells, el(d, 'span', {}, ['listed as ', this.nameOf(p.listedAs)])]));
        continue;
      }
      const cb = el(d, 'input', { type: 'checkbox', 'data-pick': p.key, 'data-k': 'tick:' + p.key }) as HTMLInputElement;
      cb.checked = this.ticks.has(p.key);
      cb.addEventListener('change', () => {
        if (cb.checked) this.ticks.add(p.key);
        else this.ticks.delete(p.key);
        this.drawPicks();
        this.focusOn('tick:' + p.key);
      });
      ul.appendChild(el(d, 'li', hits.has(p.key) ? { class: 'rs-hp-hit' } : {}, [el(d, 'label', {}, [cb, ...cells, el(d, 'span', {}, ['→ ', this.nameOf(p.name)])])]));
    }
    box.appendChild(ul);
    return box;
  }

  /** The foot, always in sight: the ticks of every device, folded or filtered out ones too. */
  private drawFoot(): void {
    this.foot.textContent = '';
    this.foot.hidden = !this.ticks.size;
    if (!this.ticks.size) return;
    this.foot.appendChild(
      this.btn('Clear ticks', 'ticks-clear', () => {
        this.ticks.clear();
        this.drawPicks();
        this.focusOn('pick-find');
      }),
    );
    this.foot.appendChild(
      this.btn(`Add ${plural(this.ticks.size, 'host')}`, 'ticks-add', () => {
        const add: RuleHost[] = [];
        for (const g of this.h.picks()) for (const p of g.picks) if (this.ticks.has(p.key)) add.push({ name: p.name, ip: p.ip });
        // (added addresses are listed now, so drawing them drops their ticks; a refused step keeps them all)
        if (this.done(this.h.add(add))) this.focusOn('pick-find');
      }, 'primary', { 'data-act': 'rs-hl-addpicked' }),
    );
  }
}
