/**
 * The one Analyze view: what is on, what breaks, the weak spots, addressing.
 *
 *   left     On / off: every failure domain, device, cable and interconnect with a switch (role="switch"; a domain's turns off its members),
 *            a search, chips (All, Devices, Cables, Non-IP, Off n), a banner while
 *            something is off. Several things can be off at once.
 *   right    What breaks (Lost / Rerouted / Kept paths and one sentence, from
 *            analysis/onoff.ts), How long until it notices (the failover
 *            timeline measured by the simulation, analysis/sim/failover-time.ts,
 *            run as a job in slices that a new off set cancels) and Weak spots
 *            (the single points of failure, ranked, each with a Turn off /
 *            Turn on that flips its switch).
 *   bottom   Addressing (addressing-task.ts), each network opening to its hosts.
 *
 * What is off is a view state of this page, never a model edit: it has its
 * own undo and redo, nothing is saved or sent, and a new model starts with
 * everything on. The diagram marks it (an-off, an-lost, an-new).
 */
import { OnOffImpact, canBeOff, domainSwitches, impactSentence, onOffImpact, switchable } from '../analysis/onoff';
import { anyPathWorks } from '../analysis/any-path';
import { type Breaks, serviceBreakText, serviceBreaks } from '../analysis/breaks';
import { Spof, WeakSpotsJob } from '../analysis/failure';
import { FailoverJob, FailoverPath, FailoverRow, FailoverTimeline, durationText } from '../analysis/sim/failover-time';
import type { Session } from '../diagram/session';
import { deviceTypeLine } from '../model/device-types';
import { nameWithId } from '../model/names';
import { lineKind, technologyText } from '../model/interconnect';
import { wireLossText } from '../analysis/wire-loss';
import { FAILURE_DOMAIN_KINDS, type Model, endpointText } from '../model/types';
import { AddressingPart } from './addressing-task';
import type { AnalyzeParts } from './analyze-controller';
import type { AnalyzeTaskModule, TaskHost } from './analyze-task';
import { el, icon } from './dom';
import { findFocusKey, focusKey } from './focus-key';
import { plural } from './plural';

/** One line of the On / off list: `name` as shown, `find` what the search looks through (ids, labels, types, both ends). */
interface ListItem {
  ref: string;
  name: string;
  sub: string;
  type: string;
  find: string;
  /** a line between devices, as its name starts: "cable", "power line", "data bus" ('' a device, a domain) */
  line: string;
  /** a failure domain: what its switch turns off */
  domain?: string[];
}

export type OnOffChip = 'all' | 'domains' | 'devices' | 'cables' | 'nonip' | 'off';

/** What the view needs of the app besides every task's needs. */
export interface OnOffHost extends TaskHost {
  replacePanel(id: string, content: HTMLElement): void;
  applyHighlight(): void;
  /** the commands' state (Undo and Redo name what they take back) */
  updateChrome(): void;
}

const CHIPS: ReadonlyArray<{ id: OnOffChip; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'domains', label: 'Domains' },
  { id: 'devices', label: 'Devices' },
  { id: 'cables', label: 'Cables' },
  { id: 'nonip', label: 'Non-IP' },
  { id: 'off', label: 'Off' },
];

/** At most this many weak spots are listed (the rest is counted). */
const WEAK_SHOWN = 40;

const KIND_TEXT: { [k in Spof['kind']]: string } = { device: 'device', cable: 'cable', lag: 'LAG', vswitch: 'virtual switch', passthrough: 'passthrough port', interconnect: 'interconnect', domain: 'failure domain' };

/** The failover bars' log scale: from this many ms (and below: at the start) … */
const SCALE_MIN = 10;
/** the marks under the bars */
const SCALE_TICKS: ReadonlyArray<[number, string]> = [
  [100, '0.1 s'],
  [1000, '1 s'],
  [10000, '10 s'],
  [60000, '1 min'],
];
/** what each protocol's timer waits for (the measured time depends on when the last one arrived) */
const HEARD: { [proto: string]: string } = { OSPF: 'hello', OSPFv3: 'hello', 'IS-IS': 'hello', EIGRP: 'hello', RIP: 'update', BGP: 'keepalive', BFD: 'control packet', LACP: 'LACPDU', VRRP: 'advertisement', HSRP: 'hello', GLBP: 'hello', CARP: 'advertisement' };
/** at most this many affected paths are listed by name */
const PATHS_SHOWN = 30;
/** the devices named per lost service (the rest is counted) */
const NAMES_SHOWN = 4;

const nameOf = (ref: string): string => ref.slice(ref.indexOf(':') + 1);
const labelOf = (model: Model, ref: string): string => {
  const ic = ref.indexOf('interconnect:') === 0 ? model.index.interconnects.get(nameOf(ref)) : undefined;
  return (ic ? lineKind(ic) + ' ' : ref.indexOf('link:') === 0 ? 'cable ' : ref.indexOf('relation:') === 0 ? 'relation ' : '') + nameOf(ref);
};

export class OneViewTask implements AnalyzeTaskModule {
  readonly addressing: AddressingPart;

  /**
   * What a screen reader hears of the banner and the What breaks summary: one polite live region that lives outside the panes
   * (they are drawn again on every change, and a region drawn again is announced again), set only when its text changes.
   */
  private live: HTMLElement;
  private said = '';
  /** the switch that is the list's one Tab stop (roving tabindex): the one last focused */
  private cursor = '';

  constructor(private host: OnOffHost) {
    this.addressing = new AddressingPart(host);
    this.live = el(host.doc, 'div', { id: 'onoff-live', class: 'sr-only', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' });
    host.doc.body.appendChild(this.live);
  }

  /** What is off, in words, sorted by ref. */
  private offNames(): string[] {
    const m = (this.host.session() as Session).model;
    return Array.from(this.off).sort().map((r) => labelOf(m, r));
  }

  /** The text of the live region now ('' while everything is on and nothing was off before). */
  private announce(): void {
    let text = '';
    if (this.off.size && this.host.session()) {
      const names = this.offNames();
      text = `${plural(this.off.size, 'thing')} off: ${names.join(', ')}. What-if only, the model is not changed. ${impactSentence(this.current(), (this.host.session() as Session).model)}${this.servedSentence()}`;
    } else if (this.said) text = 'Everything is on.';
    if (text === this.said) return;
    this.said = text;
    this.live.textContent = text;
  }

  /** what is off (refs "device:x", "link:y"): a view state, never in the model */
  readonly off = new Set<string>();
  filter = '';
  chip: OnOffChip = 'all';
  /** the steps of turning things off and on, for Undo and Redo (a view state: the model has no step for them) */
  private past: Array<{ label: string; off: string[] }> = [];
  private future: Array<{ label: string; off: string[] }> = [];

  private broken: { of: OnOffImpact; value: Breaks } | null = null;
  private impact: { model: Model; key: string; value: OnOffImpact } | null = null;
  /** the failover measurement of the current off set (a job in slices; replaced, it is cancelled) */
  private ft: { model: Model; key: string; job: FailoverJob } | null = null;
  /** the weak spots, counted in slices (a job per model) */
  private weakJob: { model: Model; job: WeakSpotsJob } | null = null;

  // ---- the state

  /** Is a device, a cable or an interconnect off? */
  isOff(ref: string): boolean {
    return this.off.has(ref);
  }

  /** What the off set does (computed again only when the set or the model changed). */
  current(): OnOffImpact {
    const s = this.host.session() as Session;
    const key = Array.from(this.off).sort().join('\n');
    if (!this.impact || this.impact.model !== s.model || this.impact.key !== key) this.impact = { model: s.model, key, value: onOffImpact(s.model, Array.from(this.off)) };
    return this.impact.value;
  }

  /** The weak spots of the model, most impact first (once per model): the structural ones at once, the paths each loses counted in slices. */
  weak(): WeakSpotsJob {
    const s = this.host.session() as Session;
    if (this.weakJob && this.weakJob.model === s.model) {
      if (!this.weakJob.job.done && !this.weakTicking) this.countWeak(this.weakJob.job);
      return this.weakJob.job;
    }
    const job = new WeakSpotsJob(s.model);
    this.weakJob = { model: s.model, job };
    this.countWeak(job);
    return job;
  }

  private weakTicking: WeakSpotsJob | null = null;
  private countWeak(job: WeakSpotsJob): void {
    const win = this.host.doc.defaultView;
    if (!win) {
      while (!job.step());
      return;
    }
    this.weakTicking = job;
    const tick = (): void => {
      if (this.weakTicking !== job) return;
      const old = this.host.doc.getElementById('onoff-weak');
      // (the view is gone, or another model came: it stops here, and showing it again goes on)
      if (!old || !this.weakJob || this.weakJob.job !== job) {
        this.weakTicking = null;
        return;
      }
      if (!job.step()) {
        win.setTimeout(tick, 0);
        return;
      }
      this.weakTicking = null;
      const a = this.host.doc.activeElement as HTMLElement | null;
      const key = a && old.contains(a) ? a.getAttribute('data-weak') : null;
      const now = this.weakSpots();
      old.replaceWith(now);
      const t = key ? findFocusKey(now, { attr: 'data-weak', value: key }) : null;
      if (t) t.focus({ preventScroll: true });
    };
    win.setTimeout(tick, 0);
  }

  private step(label: string, change: () => void): void {
    this.past.push({ label, off: Array.from(this.off) });
    if (this.past.length > 50) this.past.shift();
    this.future = [];
    change();
    this.changed();
  }

  /** Turn one device, cable or interconnect off or on (true: it changed). */
  set(ref: string, off: boolean): boolean {
    const s = this.host.session();
    // (a relation goes off only with a domain, and can be turned back on alone)
    if (!s || !(switchable(s.model, ref) || this.off.has(ref)) || this.off.has(ref) === off) return false;
    this.step(`turning ${labelOf(s.model, ref)} ${off ? 'off' : 'on'}`, () => (off ? this.off.add(ref) : this.off.delete(ref)));
    return true;
  }

  /** Flip one device, cable or interconnect; anything else (an interface, a network) is not switchable here. */
  toggle(ref: string): boolean {
    return this.set(ref, !this.off.has(ref));
  }

  /** Turn several off together (a weak spot's parts), or back on when all of them are off. */
  setAll(refs: string[], off: boolean, label: string): boolean {
    const s = this.host.session();
    const ok = refs.filter((r) => !!s && canBeOff(s.model, r));
    if (!ok.length || ok.every((r) => this.off.has(r) === off)) return false;
    this.step(`turning ${label} ${off ? 'off' : 'on'}`, () => ok.forEach((r) => (off ? this.off.add(r) : this.off.delete(r))));
    return true;
  }

  /** Turn all back on (true: something was off). */
  reset(): boolean {
    if (!this.off.size) return false;
    this.step('turning all back on', () => this.off.clear());
    return true;
  }

  /** What Undo would take back ('' none). */
  canUndo(): string {
    return this.past.length ? this.past[this.past.length - 1].label : '';
  }

  canRedo(): string {
    return this.future.length ? this.future[this.future.length - 1].label : '';
  }

  undo(): boolean {
    const p = this.past.pop();
    if (!p) return false;
    this.future.push({ label: p.label, off: Array.from(this.off) });
    this.restore(p.off);
    return true;
  }

  redo(): boolean {
    const f = this.future.pop();
    if (!f) return false;
    this.past.push({ label: f.label, off: Array.from(this.off) });
    this.restore(f.off);
    return true;
  }

  private restore(refs: string[]): void {
    this.off.clear();
    refs.forEach((r) => this.off.add(r));
    this.changed();
  }

  /** The set changed: the two panes on the sides, the diagram and the commands follow (the addressing is not touched). */
  private changed(): void {
    // (the panes are drawn again: the control that had the focus gets it back, so that a keyboard user stays where they were)
    const doc = this.host.doc;
    const a = doc.activeElement as HTMLElement | null;
    const pane = a && a.closest ? (a.closest('#ws-an-left, #ws-an-right') as HTMLElement | null) : null;
    const key = pane && a ? focusKey(a) : null;
    this.host.an().render('sides');
    if (pane && key) {
      const again = findFocusKey(pane, key);
      if (again && doc.activeElement !== again) again.focus({ preventScroll: true });
    }
    this.host.applyHighlight();
    this.host.updateChrome();
    this.announce();
  }

  /** Another model: everything is on again. */
  forNewModel(): void {
    this.off.clear();
    this.past = [];
    this.future = [];
    this.impact = null;
    this.broken = null;
    this.weakJob = null;
    this.stopFailover();
    this.cursor = '';
    this.said = '';
    this.live.textContent = '';
    this.addressing.forNewModel();
  }

  /** The marks of the diagram: what is off, the devices lost besides, the new way of the rerouted paths. */
  marks(): Map<string, string> {
    const out = new Map<string, string>();
    if (!this.off.size || !this.host.session()) return out;
    const imp = this.current();
    imp.newWay.forEach((r) => out.set(r, 'an-new'));
    imp.lostDevices.forEach((d) => out.set('device:' + d, 'an-lost'));
    this.off.forEach((r) => out.set(r, 'an-off'));
    return out;
  }

  // ---- the panes

  parts(): AnalyzeParts {
    return { left: this.left(), right: this.right(), bottom: this.addressing.build(), empty: false };
  }

  /** The things that can be switched, in the order of the list: failure domains, devices, cables, then interconnects, each by id; a relation while it is off. */
  private items(): ListItem[] {
    const m = (this.host.session() as Session).model;
    const out: ListItem[] = [];
    for (const { domain: d, refs } of domainSwitches(m)) {
      const kind = (FAILURE_DOMAIN_KINDS.find((k) => k.id === d.kind) || { label: '' }).label;
      const parts = refs.map((r) => labelOf(m, r));
      out.push({ ref: 'domain:' + d.id, name: d.label || d.id, sub: `Failure domain: ${parts.slice(0, 4).join(', ')}${parts.length > 4 ? ` and ${parts.length - 4} more` : ''}`, type: 'failure domain', find: `${d.id} ${d.label} ${kind} failure domain ${parts.join(' ')}`, line: '', domain: refs });
    }
    for (const d of m.devices.slice().sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
      const line = deviceTypeLine(d) || d.type || 'no type';
      out.push({ ref: 'device:' + d.id, name: nameWithId(d), sub: line + (d.host ? ' on ' + d.host : ''), type: line, find: `${nameWithId(d)} ${line} ${d.type} ${d.host || ''}`, line: '' });
    }
    const label = (id: string): string => (m.index.devices.get(id) || { label: '' }).label || '';
    for (const l of m.links.slice().sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
      const ends = cableEnds(l);
      out.push({ ref: 'link:' + l.id, name: l.id, sub: ends, type: 'cable', find: `${l.id} ${l.label || ''} ${ends} ${label(l.a.device)} ${label(l.b.device)}`, line: 'cable' });
    }
    for (const ic of m.interconnects.slice().sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
      const keys = ic.endpoints.map((e) => `${e.device}:${e.port}`);
      const tech = technologyText(ic);
      const ends = ic.topology === 'point_to_point' && keys.length === 2 ? keys.join(' ↔ ') : `${keys.slice(0, 4).join(', ')}${keys.length > 4 ? ` and ${keys.length - 4} more` : ''}`;
      out.push({ ref: 'interconnect:' + ic.id, name: ic.id, sub: `${tech}, ${ends}`, type: lineKind(ic), find: `${ic.id} ${ic.label || ''} ${tech} ${lineKind(ic)} non-ip interconnect ${keys.join(' ')} ${ic.endpoints.map((e) => label(e.device)).join(' ')}`, line: lineKind(ic) });
    }
    for (const r of Array.from(this.off).filter((x) => x.indexOf('relation:') === 0).sort()) out.push({ ref: r, name: `Relation ${nameOf(r)}`, sub: 'off with its failure domain', type: 'relation', find: `${nameOf(r)} relation`, line: '' });
    return out;
  }

  private shown(): ListItem[] {
    const q = this.filter.trim().toLowerCase();
    return this.items().filter((i) => {
      if (this.chip === 'domains' && !i.domain) return false;
      if (this.chip === 'devices' && i.ref.indexOf('device:') !== 0) return false;
      if (this.chip === 'cables' && i.ref.indexOf('link:') !== 0) return false;
      if (this.chip === 'nonip' && i.ref.indexOf('interconnect:') !== 0) return false;
      if (this.chip === 'off' && !this.off.has(i.ref)) return false;
      return !q || i.find.toLowerCase().indexOf(q) >= 0;
    });
  }

  private left(): HTMLElement {
    const doc = this.host.doc;
    const items = this.items();
    const count = (c: OnOffChip): number => (c === 'all' ? items.length : c === 'domains' ? items.filter((i) => i.domain).length : c === 'devices' ? items.filter((i) => i.ref.indexOf('device:') === 0).length : c === 'cables' ? items.filter((i) => i.ref.indexOf('link:') === 0).length : c === 'nonip' ? items.filter((i) => i.ref.indexOf('interconnect:') === 0).length : this.off.size);
    const search = el(doc, 'input', { type: 'search', id: 'onoff-search', placeholder: 'Find a device, cable or domain…', 'aria-label': 'Find a device, cable or failure domain', 'aria-controls': 'onoff-list', autocomplete: 'off', spellcheck: 'false' }) as HTMLInputElement;
    search.value = this.filter;
    search.addEventListener('input', () => {
      this.filter = search.value;
      this.redrawList();
    });
    search.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && search.value) {
        // (Esc empties the search first; with nothing in it, Esc is the workspace's)
        e.preventDefault();
        e.stopPropagation();
        search.value = '';
        this.filter = '';
        this.redrawList();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        const first = this.host.doc.querySelector('#onoff-list [role="switch"][tabindex="0"]') as HTMLElement | null;
        if (first) first.focus();
      }
    });
    const chips = el(doc, 'div', { class: 'onoff-chips', role: 'group', 'aria-label': 'Show' });
    const maybe: OnOffChip[] = ['domains', 'nonip'];
    if (maybe.indexOf(this.chip) >= 0 && !count(this.chip)) this.chip = 'all';
    for (const c of CHIPS) {
      if (maybe.indexOf(c.id) >= 0 && !count(c.id)) continue;
      const b = el(doc, 'button', { type: 'button', class: 'mini onoff-chip' + (this.chip === c.id ? ' active' : ''), 'data-onoff-chip': c.id, 'aria-pressed': this.chip === c.id ? 'true' : 'false' }, [`${c.label} ${count(c.id)}`]);
      b.addEventListener('click', () => {
        this.chip = c.id;
        this.host.an().render('sides');
        const again = this.host.doc.querySelector(`[data-onoff-chip="${c.id}"]`) as HTMLElement | null;
        if (again) again.focus();
      });
      chips.appendChild(b);
    }
    return el(doc, 'div', { class: 'onoff' }, [this.banner(), search, chips, el(doc, 'p', { class: 'muted small' }, ['Click a box or line in the diagram to toggle it too. Space toggles the selection; Ctrl+Z puts it back.']), this.list()]);
  }

  /** The banner of a what-if: what is off, that the model is unchanged, and the way back. */
  private banner(): HTMLElement {
    const doc = this.host.doc;
    const wrap = el(doc, 'div', { class: 'onoff-banner-slot', id: 'onoff-banner' });
    if (!this.off.size) return wrap;
    const names = this.offNames();
    const what = names.length <= 4 ? names.join(', ') : `${names.slice(0, 4).join(', ')} and ${names.length - 4} more`;
    const reset = el(doc, 'button', { type: 'button', class: 'mini', id: 'onoff-reset' }, ['Turn all back on']);
    reset.addEventListener('click', () => {
      this.reset();
      const f = this.host.doc.getElementById('onoff-search');
      if (f) f.focus();
    });
    wrap.appendChild(el(doc, 'div', { class: 'onoff-banner' }, [el(doc, 'strong', {}, [`${plural(this.off.size, 'thing')} off: `]), what + '. ', el(doc, 'span', { class: 'muted' }, ['What-if only: the model is not changed. ']), el(doc, 'span', { class: 'onoff-banner-sum' }, [impactSentence(this.current(), (this.host.session() as Session).model) + ' ']), reset]));
    return wrap;
  }

  private list(): HTMLElement {
    const doc = this.host.doc;
    const rows = this.shown();
    const ul = el(doc, 'ul', { class: 'onoff-list', id: 'onoff-list', 'aria-label': 'Devices, cables and other lines' });
    if (!rows.length) ul.appendChild(el(doc, 'li', { class: 'muted small' }, [this.chip === 'off' && !this.off.size ? 'Nothing is off.' : 'Nothing matches.']));
    // (one Tab stop: the switch last focused, else the first; the arrow keys move between the switches)
    const stop = rows.some((r) => r.ref === this.cursor) ? this.cursor : rows.length ? rows[0].ref : '';
    for (const r of rows) {
      // (a domain is off when all of it is; with a part of it off, its switch turns off the rest)
      const part = r.domain ? r.domain.filter((x) => this.off.has(x)).length : 0;
      const off = r.domain ? part === r.domain.length : this.off.has(r.ref);
      const state = part && !off ? `${part} of ${(r.domain as string[]).length} off` : off ? 'off' : 'on';
      const b = el(doc, 'button', { type: 'button', role: 'switch', class: 'onoff-sw', 'data-onoff': r.ref, tabindex: r.ref === stop ? '0' : '-1', 'aria-checked': off ? 'false' : 'true', 'aria-label': r.line ? `${r.line} ${r.name}, ${state}` : `${r.name}, ${r.type}, ${state}` }, [
        el(doc, 'span', { class: 'onoff-knob', 'aria-hidden': 'true' }),
        el(doc, 'span', { class: 'onoff-name' }, [(r.line ? r.line[0].toUpperCase() + r.line.slice(1) + ' ' : '') + r.name]),
        el(doc, 'span', { class: 'muted small onoff-sub' }, [r.sub]),
        el(doc, 'span', { class: 'onoff-state', 'aria-hidden': 'true' }, [state]),
      ]);
      b.addEventListener('click', () => this.toggleFromList(r.ref));
      b.addEventListener('focus', () => {
        this.cursor = r.ref;
        const all = ul.querySelectorAll('[role="switch"]');
        for (let i = 0; i < all.length; i++) (all[i] as HTMLElement).tabIndex = all[i] === b ? 0 : -1;
      });
      ul.appendChild(el(doc, 'li', { class: off ? 'is-off' : '' }, [b]));
    }
    ul.addEventListener('keydown', (e) => this.listKey(e, ul));
    return ul;
  }

  /** Arrows, Home and End move between the switches; a letter goes to the search (Space and Enter toggle: they are the button's own). */
  private listKey(e: KeyboardEvent, ul: HTMLElement): void {
    const t = e.target as HTMLElement;
    if (e.ctrlKey || e.metaKey || e.altKey || !t.hasAttribute('data-onoff')) return;
    const all = Array.from(ul.querySelectorAll('[role="switch"]')) as HTMLElement[];
    const i = all.indexOf(t);
    let to = -1;
    if (e.key === 'ArrowDown') to = Math.min(all.length - 1, i + 1);
    else if (e.key === 'ArrowUp') to = Math.max(0, i - 1);
    else if (e.key === 'Home') to = 0;
    else if (e.key === 'End') to = all.length - 1;
    if (to >= 0) {
      e.preventDefault();
      e.stopPropagation();
      all[to].focus();
      return;
    }
    if (e.key.length === 1 && e.key !== ' ') {
      const search = this.host.doc.getElementById('onoff-search') as HTMLInputElement | null;
      if (!search) return;
      // (typing finds: the letter starts or goes on with the search)
      e.preventDefault();
      e.stopPropagation();
      search.focus();
      search.value += e.key;
      this.filter = search.value;
      this.redrawList();
    }
  }

  /** A switch of the list: the panes follow and the focus stays on it. */
  private toggleFromList(ref: string): void {
    this.cursor = ref;
    const d = ref.indexOf('domain:') === 0 ? this.items().find((i) => i.ref === ref) : undefined;
    if (d && d.domain) this.setAll(d.domain, !d.domain.every((r) => this.off.has(r)), `failure domain ${d.name}`);
    else this.toggle(ref);
    const left = this.host.doc.getElementById('ws-an-left');
    const t = left ? findFocusKey(left, { attr: 'data-onoff', value: ref }) : null;
    if (t) t.focus({ preventScroll: true });
  }

  /** Only the list (the search keeps its caret while typing). */
  private redrawList(): void {
    const old = this.host.doc.getElementById('onoff-list');
    if (old && this.host.session()) old.replaceWith(this.list());
  }

  private right(): HTMLElement {
    const doc = this.host.doc;
    return el(doc, 'div', { class: 'onoff-right' }, [this.breaks(), this.failover(), this.weakSpots()]);
  }

  /** What breaks: the chips and the sentence (or why there is nothing yet). */
  private breaks(): HTMLElement {
    const doc = this.host.doc;
    const sec = el(doc, 'section', { class: 'onoff-breaks', 'aria-labelledby': 'onoff-breaks-h' }, [el(doc, 'h3', { class: 'sr-only', id: 'onoff-breaks-h' }, ['What breaks'])]);
    if (!this.off.size) {
      sec.appendChild(el(doc, 'p', { class: 'muted', 'data-onoff-empty': '' }, ['Everything is on. Turn something off to see what breaks.']));
      return sec;
    }
    const imp = this.current();
    const p = imp.pairs;
    const chips = el(doc, 'div', { class: 'onoff-sum', role: 'group', 'aria-label': 'Paths' });
    for (const [id, n, text] of [
      ['lost', p.lost, 'Lost'],
      ['rerouted', p.rerouted, 'Rerouted'],
      ['kept', p.kept, 'Kept'],
    ] as Array<[string, number, string]>) chips.appendChild(el(doc, 'span', { class: `onoff-count onoff-${id}`, 'data-onoff-count': id }, [el(doc, 'strong', {}, [String(n)]), ' ' + text]));
    sec.appendChild(chips);
    sec.appendChild(el(doc, 'p', { id: 'onoff-sentence', 'data-onoff-sentence': '' }, [impactSentence(imp, (this.host.session() as Session).model)]));
    const note = [`${p.total} of ${plural(p.eligible, 'pair')} of devices have a path when everything is on; these are counted${p.omitted ? ` (${plural(p.omitted, 'device')} beyond the limit left out)` : ''}.`, 'Counted without time: how long it takes is measured below.'].join(' ');
    const served = this.served();
    if (served) sec.appendChild(served);
    const wires = this.wired(imp);
    if (wires) sec.appendChild(wires);
    sec.appendChild(el(doc, 'p', { class: 'muted small' }, [note]));
    return sec;
  }

  /** The services the current set breaks (worked out once per set; null while nothing is off). */
  private services(): Breaks | null {
    const imp = this.current();
    if (!imp.result) return null;
    if (!this.broken || this.broken.of !== imp) this.broken = { of: imp, value: serviceBreaks((this.host.session() as Session).model, imp.result) };
    return this.broken.value;
  }

  /** Under the sentence: one line per kind of service that is lost (null: the model states none). */
  private served(): HTMLElement | null {
    const b = this.services();
    if (!b || !b.stated) return null;
    const doc = this.host.doc;
    const model = (this.host.session() as Session).model;
    const name = (id: string): string => {
      const d = model.index.devices.get(id);
      return d ? nameWithId(d) : id;
    };
    const lines: HTMLElement[] = [];
    for (const s of b.services) {
      const who = `${s.devices.slice(0, NAMES_SHOWN).map(name).join(', ')}${s.devices.length > NAMES_SHOWN ? ', …' : ''}`;
      lines.push(el(doc, 'li', { class: `is-${s.state}`, 'data-break': s.kind }, [el(doc, 'strong', {}, [serviceBreakText(s)]), ` (${who})`]));
    }
    if (b.undecided.length) lines.push(el(doc, 'li', { class: 'muted' }, [`Can't be determined: ${b.undecided.slice(0, NAMES_SHOWN).map((x) => `“${x}”`).join(', ')}${b.undecided.length > NAMES_SHOWN ? ` and ${b.undecided.length - NAMES_SHOWN} more` : ''}`]));
    if (!lines.length) return el(doc, 'p', { class: 'small onoff-served-none', 'data-onoff-served': 'none' }, ['No service of the model is lost for a device that is still up.']);
    return el(doc, 'ul', { class: 'onoff-served', 'data-onoff-served': '', 'aria-label': 'Services' }, lines);
  }

  /** One line per technology whose data or signal no longer arrives on the non-IP side (null: none). */
  private wired(imp: OnOffImpact): HTMLElement | null {
    const doc = this.host.doc;
    const w = imp.wires;
    if (!w.losses.length && !w.more) return null;
    const lines = w.losses.map((l) => {
      const who = l.devices.slice(0, NAMES_SHOWN).map((d) => `${d.device} from ${d.from.slice(0, NAMES_SHOWN).join(', ')}${d.from.length > NAMES_SHOWN ? ', …' : ''}`);
      return el(doc, 'li', { class: `is-${l.state}`, 'data-wire-loss': l.cls }, [el(doc, 'strong', {}, [wireLossText(l)]), ` (${who.join('; ')}${l.devices.length > NAMES_SHOWN ? '; …' : ''})`]);
    });
    if (w.more) lines.push(el(doc, 'li', { class: 'muted' }, ['Not every data and signal connection is looked at: the model has too many.']));
    return el(doc, 'ul', { class: 'onoff-served', 'data-onoff-wires': '', 'aria-label': 'Data and signals' }, lines);
  }

  /** The same for a screen reader, short ('' none). */
  private servedSentence(): string {
    const b = this.services();
    if (!b) return '';
    const bits = b.services.map(serviceBreakText);
    return bits.length ? ` ${bits.join('; ')}.` : '';
  }

  // ---- how long until it notices (the failover timeline, measured by the simulation)

  /** The measurement of the current off set: the running or finished job (a new set or model cancels the old one). */
  private failoverJob(): FailoverJob | null {
    const s = this.host.session();
    if (!s || !this.off.size) {
      this.stopFailover();
      return null;
    }
    const key = Array.from(this.off).sort().join('\n');
    if (this.ft && this.ft.model === s.model && this.ft.key === key) return this.ft.job;
    this.stopFailover();
    const imp = this.current();
    const job = new FailoverJob(s.model, imp.off, { pairs: imp.affected });
    const slot = { model: s.model, key, job };
    this.ft = slot;
    const win = this.host.doc.defaultView;
    if (!win) {
      job.runAll();
      return job;
    }
    const tick = (): void => {
      if (this.ft !== slot) return;
      // the view is gone (another workspace, the model closed): stop; showing it again starts again
      if (!this.host.doc.getElementById('onoff-failover')) {
        this.stopFailover();
        return;
      }
      if (job.step(30)) this.redrawFailover();
      else {
        this.drawFailoverProgress(job);
        win.setTimeout(tick, 0);
      }
    };
    win.setTimeout(tick, 0);
    return job;
  }

  /** Cancel the measurement (a new set, a new model, the view gone). */
  private stopFailover(): void {
    if (this.ft) this.ft.job.cancel();
    this.ft = null;
  }

  private drawFailoverProgress(job: FailoverJob): void {
    const t = this.host.doc.getElementById('onoff-ft-progress');
    const txt = progressText(job);
    if (t && t.textContent !== txt) t.textContent = txt;
    const bar = this.host.doc.getElementById('onoff-ft-bar') as HTMLProgressElement | null;
    if (bar) bar.value = job.progress.fraction;
  }

  /** Only the section (the focus elsewhere in the pane stays). */
  private redrawFailover(): void {
    const old = this.host.doc.getElementById('onoff-failover');
    if (old && this.host.session()) old.replaceWith(this.failover());
  }

  /** How long until it notices: per mechanism the time to detect and to switch over, the paths, the tips. */
  private failover(): HTMLElement {
    const doc = this.host.doc;
    const sec = el(doc, 'section', { class: 'onoff-ft', id: 'onoff-failover', 'aria-labelledby': 'onoff-ft-h' }, [el(doc, 'h3', { class: 'an-dock-title', id: 'onoff-ft-h' }, ['How long until it notices'])]);
    const job = this.failoverJob();
    if (!job) {
      sec.setAttribute('data-ft-state', 'empty');
      sec.appendChild(el(doc, 'p', { class: 'muted', 'data-ft-empty': '' }, ['Nothing is off. Turn something off to measure, in the simulation, how long the network takes to notice and to switch over.']));
      return sec;
    }
    const r = job.result;
    if (!r) {
      sec.setAttribute('data-ft-state', 'running');
      sec.setAttribute('aria-busy', 'true');
      const bar = el(doc, 'progress', { id: 'onoff-ft-bar', max: '1', 'aria-labelledby': 'onoff-ft-progress' }) as HTMLProgressElement;
      bar.value = job.progress.fraction;
      sec.appendChild(el(doc, 'p', { class: 'muted small', id: 'onoff-ft-progress', role: 'status' }, [progressText(job)]));
      sec.appendChild(bar);
      return sec;
    }
    sec.setAttribute('data-ft-state', 'done');
    sec.setAttribute('data-ft-off', r.off.join(' '));
    if (!r.rows.length && !r.paths.length) {
      sec.appendChild(el(doc, 'p', { class: 'muted', 'data-ft-quiet': '' }, ['Nothing had to react: the simulation saw no protocol notice anything and no path was affected.']));
      sec.appendChild(this.ftFoot(r));
      return sec;
    }
    if (r.rows.length) {
      sec.appendChild(
        el(doc, 'div', { class: 'onoff-ft-legend muted small', 'aria-hidden': 'true' }, [
          el(doc, 'span', { class: 'onoff-ft-key onoff-ft-detect' }),
          ' detected ',
          el(doc, 'span', { class: 'onoff-ft-key onoff-ft-switch' }),
          ' switched over ',
          el(doc, 'span', { class: 'onoff-ft-key onoff-ft-never' }),
          ' never (log scale)',
        ]),
      );
      const ul = el(doc, 'ul', { class: 'onoff-ft-rows', 'aria-label': 'Mechanisms that reacted' });
      for (const row of r.rows) ul.appendChild(this.ftRow(row, r.horizonMs));
      sec.appendChild(ul);
      sec.appendChild(this.ftScale(r.horizonMs));
    }
    if (r.paths.length || r.omittedPaths) sec.appendChild(this.ftPaths(r));
    if (r.tips.length) {
      const tips = el(doc, 'ul', { class: 'onoff-ft-tips', 'aria-label': 'Tips' });
      for (const t of r.tips) tips.appendChild(el(doc, 'li', { 'data-ft-tip': '' }, [icon(doc, 'info'), ' ', t]));
      sec.appendChild(tips);
    }
    sec.appendChild(this.ftFoot(r));
    return sec;
  }

  /** One mechanism: its name and place, the bars, the times with the configured bound. */
  private ftRow(row: FailoverRow, horizonMs: number): HTMLElement {
    const doc = this.host.doc;
    const track = el(doc, 'div', { class: 'onoff-ft-track', 'aria-hidden': 'true' });
    if (row.never) track.appendChild(el(doc, 'span', { class: 'onoff-ft-bar onoff-ft-never' }));
    else if (row.detectMs !== null) {
      const d = el(doc, 'span', { class: 'onoff-ft-bar onoff-ft-detect' });
      d.style.width = `${logPos(row.detectMs, horizonMs)}%`;
      track.appendChild(d);
      if (row.switchMs !== null && row.switchMs > row.detectMs) {
        const w = el(doc, 'span', { class: 'onoff-ft-bar onoff-ft-switch' });
        w.style.left = `${logPos(row.detectMs, horizonMs)}%`;
        w.style.width = `${Math.max(0.5, logPos(row.switchMs, horizonMs) - logPos(row.detectMs, horizonMs))}%`;
        track.appendChild(w);
      }
    }
    return el(doc, 'li', { class: row.never ? 'is-never' : '', 'data-ft-row': row.mechanism }, [
      el(doc, 'div', { class: 'onoff-ft-head' }, [el(doc, 'span', { class: 'onoff-ft-mech' }, [row.mechanism]), ' ', el(doc, 'span', { class: 'muted small' }, [row.where])]),
      track,
      el(doc, 'div', { class: 'small onoff-ft-time', 'data-ft-time': '' }, [rowTimeText(row)]),
    ]);
  }

  /** The marks under the bars (the same log scale). */
  private ftScale(horizonMs: number): HTMLElement {
    const doc = this.host.doc;
    const s = el(doc, 'div', { class: 'onoff-ft-scale muted small', 'aria-hidden': 'true' });
    // (a mark too close to the horizon's, at the end, is left out: their texts would overlap)
    const marks = SCALE_TICKS.filter(([ms]) => ms < horizonMs && logPos(horizonMs, horizonMs) - logPos(ms, horizonMs) >= 20).concat([[horizonMs, durationText(horizonMs)]]);
    for (const [ms, t] of marks) {
      const m = el(doc, 'span', {}, [t]);
      m.style.left = `${logPos(ms, horizonMs)}%`;
      s.appendChild(m);
    }
    return s;
  }

  /** The affected paths: a summary, then each by name. */
  private ftPaths(r: FailoverTimeline): HTMLElement {
    const doc = this.host.doc;
    const by = (st: FailoverPath['state']): FailoverPath[] => r.paths.filter((p) => p.state === st);
    const back = by('restored');
    const bits: string[] = [];
    if (back.length) {
      const last = Math.max(...back.map((p) => p.restoredMs as number));
      bits.push(last === 0 ? `${plural(back.length, 'path')} kept working` : `${plural(back.length, 'path')} worked again, the last after ${durationText(last)}`);
    }
    if (by('never').length) bits.push(`${by('never').length} never (traffic lost until it is fixed)`);
    if (by('lost').length) bits.push(`${by('lost').length} lost`);
    const nm = by('not-measured').length + r.omittedPaths;
    if (nm) bits.push(`${nm} not measured${r.omittedPaths ? ` (${r.omittedPaths} more than the ${r.paths.length} probed)` : ''}`);
    const det = el(doc, 'details', { class: 'onoff-ft-paths' }, [el(doc, 'summary', { 'data-ft-paths': '' }, [`Paths: ${bits.join('; ')}.`])]);
    const ul = el(doc, 'ul', {});
    for (const p of r.paths.slice(0, PATHS_SHOWN)) {
      const t = p.state === 'restored' ? (p.restoredMs ? `worked again after ${durationText(p.restoredMs)}` : 'kept working') : p.state === 'never' ? 'never' : p.state === 'lost' ? 'lost' : 'not measured';
      ul.appendChild(el(doc, 'li', { 'data-ft-path': p.state }, [el(doc, 'span', {}, [`${p.from} → ${p.to}: `]), el(doc, 'strong', {}, [t]), p.why && p.state !== 'restored' ? el(doc, 'span', { class: 'muted small' }, [` (${p.why})`]) : null]));
    }
    if (r.paths.length > PATHS_SHOWN) ul.appendChild(el(doc, 'li', { class: 'muted small' }, [`… and ${r.paths.length - PATHS_SHOWN} more`]));
    det.appendChild(ul);
    return det;
  }

  /** How it was measured, and how long the simulation ran. */
  private ftFoot(r: FailoverTimeline): HTMLElement {
    const end = r.cut === 'settled' ? `until it was quiet, ${durationText(r.endMs)} after` : r.cut === 'horizon' ? `to its horizon, ${durationText(r.endMs)} after` : `until its work budget ended, ${durationText(r.endMs)} after`;
    return el(this.host.doc, 'p', { class: 'muted small', 'data-ft-foot': '' }, [
      `Measured in a simulation of the model (its timers): it settles, everything that is off goes off at once, and it runs ${end}. A measured time depends on when the last hello or keepalive arrived: plan with the configured bound.`,
    ]);
  }

  /** Weak spots: the single points of failure, most impact first, each with its switch. */
  private weakSpots(): HTMLElement {
    const doc = this.host.doc;
    const job = this.weak();
    const spofs = job.spots;
    const sec = el(doc, 'section', { class: 'onoff-weak', id: 'onoff-weak', 'aria-labelledby': 'onoff-weak-h' }, [el(doc, 'h3', { class: 'an-dock-title', id: 'onoff-weak-h' }, ['Weak spots'])]);
    if (!job.done) sec.appendChild(el(doc, 'p', { class: 'muted small', 'data-weak-counting': '' }, ['Counting the paths that each device and line carries alone …']));
    if (!spofs.length && !job.done) return sec;
    const nothing = spofs.length ? '' : nothingToLose((this.host.session() as Session).model);
    if (nothing) {
      sec.appendChild(el(doc, 'p', { class: 'muted', 'data-onoff-nothing': '' }, [nothing]));
      return sec;
    }
    if (!spofs.length) {
      sec.appendChild(el(doc, 'p', { class: 'onoff-green', 'data-onoff-none': '' }, [icon(doc, 'ok'), ' No single device or line takes anything down on its own.']));
      return sec;
    }
    sec.appendChild(el(doc, 'p', { class: 'muted small' }, [`${plural(spofs.length, 'component')} whose loss alone cuts something off or ends a path between others, most first.`]));
    const ul = el(doc, 'ul', { class: 'onoff-weak-list' });
    for (const s of spofs.slice(0, WEAK_SHOWN)) ul.appendChild(this.weakRow(s));
    if (spofs.length > WEAK_SHOWN) ul.appendChild(el(doc, 'li', { class: 'muted small', 'data-more': '' }, [`… and ${spofs.length - WEAK_SHOWN} more (the first ${WEAK_SHOWN} are listed)`]));
    sec.appendChild(ul);
    return sec;
  }

  /** What losing a weak spot takes down, in a few words. */
  private takes(s: Spof): string {
    const out: string[] = [];
    const cut = s.isolated.reduce((a, g) => a.concat(g), [] as string[]);
    if (cut.length) out.push(`cuts off ${cut.slice(0, 4).join(', ')}${cut.length > 4 ? `, … (${cut.length})` : ''}`);
    if (s.relations.length) out.push(`${plural(s.relations.length, 'relation')} down`);
    if (s.guests.length) out.push(`${plural(s.guests.length, 'guest')} down`);
    if (s.powerless.length) out.push(`${plural(s.powerless.length, 'device')} without power`);
    if (s.wires.length) out.push(`data or a signal lost for ${plural(s.wires.length, 'device')}`);
    if (s.paths) out.push(`${plural(s.paths, 'path')} lost`);
    return out.join(' · ');
  }

  private weakRow(s: Spof): HTMLElement {
    const doc = this.host.doc;
    const model = (this.host.session() as Session).model;
    const refs = s.fail.filter((r) => switchable(model, r));
    const isOff = refs.length > 0 && refs.every((r) => this.off.has(r));
    const ic = s.kind === 'interconnect' ? model.index.interconnects.get(nameOf(s.ref)) : undefined;
    const name = `${ic ? lineKind(ic) : KIND_TEXT[s.kind]} ${weakName(model, s.ref)}`;
    const kids: Array<Node | string | null> = [el(doc, 'span', { class: 'onoff-weak-name' }, [name[0].toUpperCase() + name.slice(1)]), el(doc, 'span', { class: 'muted small onoff-weak-takes' }, [' ' + this.takes(s) + (s.note ? ` (${s.note})` : '')])];
    if (refs.length) {
      const b = el(doc, 'button', { type: 'button', class: 'mini', 'data-weak': s.ref, 'aria-label': `${isOff ? 'Turn on' : 'Turn off'} ${name}` }, [isOff ? 'Turn on' : 'Turn off']);
      b.addEventListener('click', () => {
        this.setAll(refs, !isOff, name);
        const right = this.host.doc.getElementById('ws-an-right');
        const t = right ? findFocusKey(right, { attr: 'data-weak', value: s.ref }) : null;
        if (t) t.focus({ preventScroll: true });
      });
      kids.push(' ', b);
    } else kids.push(el(doc, 'span', { class: 'muted small' }, [' (a port: turn off its device or cable)']));
    return el(doc, 'li', { class: isOff ? 'is-off' : '', 'data-weak-row': s.ref }, kids);
  }
}

/** A cable's two ends, as its form names them ("r1:eth0 ↔ inet": an end may be a whole device). */
function cableEnds(l: Model['links'][number]): string {
  return `${endpointText(l.a)} ↔ ${endpointText(l.b)}`;
}

/** A weak spot's name: a device with its label, a cable with its two ends, anything else by its id. */
function weakName(model: Model, ref: string): string {
  const id = nameOf(ref);
  const d = ref.indexOf('device:') === 0 ? model.index.devices.get(id) : undefined;
  if (d) return nameWithId(d);
  const l = ref.indexOf('link:') === 0 ? model.index.links.get(id) : undefined;
  return l ? `${id} (${cableEnds(l)})` : id;
}

/** Why Weak spots can't say anything yet ('' it can): without a cable, or without one working path, nothing can be lost. */
function nothingToLose(model: Model): string {
  if (!model.links.length && !model.interconnects.length) return 'Nothing is connected yet, so there is nothing to lose.';
  if (!anyPathWorks(model)) return 'No two devices reach each other yet, so there is nothing to lose. Trace path says what stops them.';
  return '';
}

/** A time on the bars' log scale, in % of the track (10 ms and less at the start, the horizon at the end). */
function logPos(ms: number, horizonMs: number): number {
  if (ms <= SCALE_MIN) return 0;
  return Math.min(100, (100 * Math.log(ms / SCALE_MIN)) / Math.log(Math.max(horizonMs, SCALE_MIN * 10) / SCALE_MIN));
}

/** "Measuring in the simulation: settling the network …", "… 32 s after the failure". */
function progressText(job: FailoverJob): string {
  const p = job.progress;
  if (p.phase === 'paths') return 'Measuring in the simulation: finding the paths to wait for …';
  if (p.phase === 'settle') return 'Measuring in the simulation: the network settles before anything goes off …';
  return `Measuring in the simulation: ${durationText(p.afterMs)} after the failure …`;
}

/** "detected after 32 s, switched over after 32.2 s (dead interval: 40 s …; up to 40 s, depending on when the last hello arrived)" */
function rowTimeText(row: FailoverRow): string {
  if (row.never) return 'never: the router keeps the route and the traffic is lost until someone fixes it (no tracking)';
  if (row.detectMs === null) return row.why;
  let t = row.detectMs === 0 ? 'detected at once' : `detected after ${durationText(row.detectMs)}`;
  if (row.switchMs !== null && row.switchMs !== row.detectMs) t += `, switched over after ${durationText(row.switchMs)}`;
  const heard = HEARD[row.mechanism.split(' ')[0]];
  const bits: string[] = [];
  if (row.timer) bits.push(row.timer);
  if (row.boundMs !== null && row.boundMs > 0 && heard) bits.push(`up to ${durationText(row.boundMs)}, depending on when the last ${heard} arrived`);
  return bits.length ? `${t} (${bits.join('; ')})` : t;
}
