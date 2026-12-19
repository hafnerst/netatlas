/**
 * The one Analyze view: what is on, what breaks, the weak spots, addressing.
 *
 *   left     On / off: every device and cable with a switch (role="switch"),
 *            a search, chips (All, Devices, Cables, Off n), a banner while
 *            something is off. Several things can be off at once.
 *   right    What breaks (Lost / Rerouted / Kept paths and one sentence, from
 *            analysis/onoff.ts) and Weak spots (the single points of failure,
 *            ranked, each with a Turn off / Turn on that flips its switch).
 *   bottom   Addressing (addressing-task.ts), each network opening to its hosts.
 *
 * What is off is a view state of this page, never a model edit: it has its
 * own undo and redo, nothing is saved or sent, and a new model starts with
 * everything on. The diagram marks it (an-off, an-lost, an-new).
 */
import { OnOffImpact, impactSentence, onOffImpact, switchable } from '../analysis/onoff';
import { Spof, singlePointsOfFailure } from '../analysis/failure';
import type { Session } from '../diagram/session';
import type { Model } from '../model/types';
import { AddressingPart } from './addressing-task';
import type { AnalyzeParts } from './analyze-controller';
import type { AnalyzeTaskModule, TaskHost } from './analyze-task';
import { el, icon } from './dom';
import { findFocusKey, focusKey } from './focus-key';
import { plural } from './plural';

export type OnOffChip = 'all' | 'devices' | 'cables' | 'off';

/** What the view needs of the app besides every task's needs. */
export interface OnOffHost extends TaskHost {
  replacePanel(id: string, content: HTMLElement): void;
  applyHighlight(): void;
  /** the commands' state (Undo and Redo name what they take back) */
  updateChrome(): void;
}

const CHIPS: ReadonlyArray<{ id: OnOffChip; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'devices', label: 'Devices' },
  { id: 'cables', label: 'Cables' },
  { id: 'off', label: 'Off' },
];

/** At most this many weak spots are listed (the rest is counted). */
const WEAK_SHOWN = 40;

const KIND_TEXT: { [k in Spof['kind']]: string } = { device: 'device', cable: 'cable', lag: 'LAG', vswitch: 'virtual switch', passthrough: 'passthrough port' };

const nameOf = (ref: string): string => ref.slice(ref.indexOf(':') + 1);
const labelOf = (ref: string): string => (ref.indexOf('link:') === 0 ? 'cable ' : '') + nameOf(ref);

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

  /** The text of the live region now ('' while everything is on and nothing was off before). */
  private announce(): void {
    let text = '';
    if (this.off.size && this.host.session()) {
      const names = Array.from(this.off).sort().map(labelOf);
      text = `${plural(this.off.size, 'thing')} off: ${names.join(', ')}. What-if only, the model is not changed. ${impactSentence(this.current())}`;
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

  private impact: { model: Model; key: string; value: OnOffImpact } | null = null;
  private weakCache: { model: Model; spofs: Spof[] } | null = null;

  // ---- the state

  /** Is a device or a cable off? */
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

  /** The weak spots of the model, most impact first (computed when first asked, once per model). */
  weak(): Spof[] {
    const s = this.host.session() as Session;
    if (!this.weakCache || this.weakCache.model !== s.model) this.weakCache = { model: s.model, spofs: singlePointsOfFailure(s.model) };
    return this.weakCache.spofs;
  }

  private step(label: string, change: () => void): void {
    this.past.push({ label, off: Array.from(this.off) });
    if (this.past.length > 50) this.past.shift();
    this.future = [];
    change();
    this.changed();
  }

  /** Turn one device or cable off or on (true: it changed). */
  set(ref: string, off: boolean): boolean {
    const s = this.host.session();
    if (!s || !switchable(s.model, ref) || this.off.has(ref) === off) return false;
    this.step(`turning ${labelOf(ref)} ${off ? 'off' : 'on'}`, () => (off ? this.off.add(ref) : this.off.delete(ref)));
    return true;
  }

  /** Flip one device or cable; anything else (an interface, a network) is not switchable here. */
  toggle(ref: string): boolean {
    return this.set(ref, !this.off.has(ref));
  }

  /** Turn several off together (a weak spot's parts), or back on when all of them are off. */
  setAll(refs: string[], off: boolean, label: string): boolean {
    const s = this.host.session();
    const ok = refs.filter((r) => !!s && switchable(s.model, r));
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
    this.weakCache = null;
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

  /** The things that can be switched, in the order of the list: devices, then cables, each by id. */
  private items(): Array<{ ref: string; name: string; sub: string; type: string; cable: boolean }> {
    const m = (this.host.session() as Session).model;
    const out: Array<{ ref: string; name: string; sub: string; type: string; cable: boolean }> = [];
    for (const d of m.devices.slice().sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) out.push({ ref: 'device:' + d.id, name: d.id, sub: d.type + (d.host ? ' on ' + d.host : ''), type: d.type, cable: false });
    for (const l of m.links.slice().sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) out.push({ ref: 'link:' + l.id, name: l.id, sub: `${l.a.device}:${l.a.iface} ↔ ${l.b.device}:${l.b.iface}`, type: 'cable', cable: true });
    return out;
  }

  private shown(): Array<{ ref: string; name: string; sub: string; type: string; cable: boolean }> {
    const q = this.filter.trim().toLowerCase();
    return this.items().filter((i) => {
      if (this.chip === 'devices' && i.cable) return false;
      if (this.chip === 'cables' && !i.cable) return false;
      if (this.chip === 'off' && !this.off.has(i.ref)) return false;
      return !q || (i.name + ' ' + i.sub).toLowerCase().indexOf(q) >= 0;
    });
  }

  private left(): HTMLElement {
    const doc = this.host.doc;
    const items = this.items();
    const count = (c: OnOffChip): number => (c === 'all' ? items.length : c === 'devices' ? items.filter((i) => !i.cable).length : c === 'cables' ? items.filter((i) => i.cable).length : this.off.size);
    const search = el(doc, 'input', { type: 'search', id: 'onoff-search', placeholder: 'Find a device or cable…', 'aria-label': 'Find a device or cable', 'aria-controls': 'onoff-list', autocomplete: 'off', spellcheck: 'false' }) as HTMLInputElement;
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
    for (const c of CHIPS) {
      const b = el(doc, 'button', { type: 'button', class: 'mini onoff-chip' + (this.chip === c.id ? ' active' : ''), 'data-onoff-chip': c.id, 'aria-pressed': this.chip === c.id ? 'true' : 'false' }, [`${c.label} ${count(c.id)}`]);
      b.addEventListener('click', () => {
        this.chip = c.id;
        this.host.an().render('sides');
        const again = this.host.doc.querySelector(`[data-onoff-chip="${c.id}"]`) as HTMLElement | null;
        if (again) again.focus();
      });
      chips.appendChild(b);
    }
    return el(doc, 'div', { class: 'onoff' }, [this.banner(), search, chips, el(doc, 'p', { class: 'muted small' }, ['Click a box or cable in the diagram to toggle it too. Space toggles the selection; Ctrl+Z puts it back.']), this.list()]);
  }

  /** The banner of a what-if: what is off, that the model is unchanged, and the way back. */
  private banner(): HTMLElement {
    const doc = this.host.doc;
    const wrap = el(doc, 'div', { class: 'onoff-banner-slot', id: 'onoff-banner' });
    if (!this.off.size) return wrap;
    const names = Array.from(this.off).sort().map(labelOf);
    const what = names.length <= 4 ? names.join(', ') : `${names.slice(0, 4).join(', ')} and ${names.length - 4} more`;
    const reset = el(doc, 'button', { type: 'button', class: 'mini', id: 'onoff-reset' }, ['Turn all back on']);
    reset.addEventListener('click', () => {
      this.reset();
      const f = this.host.doc.getElementById('onoff-search');
      if (f) f.focus();
    });
    wrap.appendChild(el(doc, 'div', { class: 'onoff-banner' }, [el(doc, 'strong', {}, [`${plural(this.off.size, 'thing')} off: `]), what + '. ', el(doc, 'span', { class: 'muted' }, ['What-if only: the model is not changed. ']), reset]));
    return wrap;
  }

  private list(): HTMLElement {
    const doc = this.host.doc;
    const rows = this.shown();
    const ul = el(doc, 'ul', { class: 'onoff-list', id: 'onoff-list', 'aria-label': 'Devices and cables' });
    if (!rows.length) ul.appendChild(el(doc, 'li', { class: 'muted small' }, [this.chip === 'off' && !this.off.size ? 'Nothing is off.' : 'Nothing matches.']));
    // (one Tab stop: the switch last focused, else the first; the arrow keys move between the switches)
    const stop = rows.some((r) => r.ref === this.cursor) ? this.cursor : rows.length ? rows[0].ref : '';
    for (const r of rows) {
      const off = this.off.has(r.ref);
      const b = el(doc, 'button', { type: 'button', role: 'switch', class: 'onoff-sw', 'data-onoff': r.ref, tabindex: r.ref === stop ? '0' : '-1', 'aria-checked': off ? 'false' : 'true', 'aria-label': r.cable ? `cable ${r.name}, ${off ? 'off' : 'on'}` : `${r.name}, ${r.type}, ${off ? 'off' : 'on'}` }, [
        el(doc, 'span', { class: 'onoff-knob', 'aria-hidden': 'true' }),
        el(doc, 'span', { class: 'onoff-name' }, [(r.cable ? 'Cable ' : '') + r.name]),
        el(doc, 'span', { class: 'muted small onoff-sub' }, [r.sub]),
        el(doc, 'span', { class: 'onoff-state', 'aria-hidden': 'true' }, [off ? 'off' : 'on']),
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
    this.toggle(ref);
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
    return el(doc, 'div', { class: 'onoff-right' }, [this.breaks(), this.weakSpots()]);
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
    sec.appendChild(el(doc, 'p', { id: 'onoff-sentence', 'data-onoff-sentence': '' }, [impactSentence(imp)]));
    const note = [`A path is an ordered pair of addressed devices (${p.total} of ${p.eligible} checked${p.omitted ? `; ${plural(p.omitted, 'device')} beyond the limit are not` : ''}).`, 'Static: no convergence or recovery time.'].join(' ');
    sec.appendChild(el(doc, 'p', { class: 'muted small' }, [note]));
    return sec;
  }

  /** Weak spots: the single points of failure, most impact first, each with its switch. */
  private weakSpots(): HTMLElement {
    const doc = this.host.doc;
    const spofs = this.weak();
    const sec = el(doc, 'section', { class: 'onoff-weak', 'aria-labelledby': 'onoff-weak-h' }, [el(doc, 'h3', { class: 'an-dock-title', id: 'onoff-weak-h' }, ['Weak spots'])]);
    if (!spofs.length) {
      sec.appendChild(el(doc, 'p', { class: 'onoff-green', 'data-onoff-none': '' }, [icon(doc, 'ok'), ' No single device or cable takes anything down on its own.']));
      return sec;
    }
    sec.appendChild(el(doc, 'p', { class: 'muted small' }, [`${plural(spofs.length, 'component')} whose loss alone cuts something off, most first.`]));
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
    return out.join(' · ');
  }

  private weakRow(s: Spof): HTMLElement {
    const doc = this.host.doc;
    const model = (this.host.session() as Session).model;
    const refs = s.fail.filter((r) => switchable(model, r));
    const isOff = refs.length > 0 && refs.every((r) => this.off.has(r));
    const name = `${KIND_TEXT[s.kind]} ${nameOf(s.ref)}`;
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
