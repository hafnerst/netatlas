/**
 * A suggestion list for a text field: an ARIA 1.2 combobox (the field keeps the focus; Arrow keys move the active option,
 * Enter or a click chooses it, Esc closes the list), as the documentation-link field has it (ui/doc-links.ts) but for any
 * list: the ruleset grid's host, interface, zone and group cells. A custom list rather than a <datalist> (Firefox opens a
 * datalist only on a second click, and a model can have thousands of hosts and addresses, so the list is filtered and
 * bounded here). Names reach the page only as text nodes.
 */
import { el } from './dom';

export interface Suggestion {
  /** what the field gets */
  value: string;
  /** a second, dimmer line: what it is ("Device", "Interface · 10.0.0.1/24") */
  detail?: string;
  /** the cells a choice sets together (a host and the address beside it): the grid writes them as one edit */
  cells?: ReadonlyArray<{ col: string; value: string }>;
}

export const SUGGEST_MAX = 50;

let uid = 0;

export class Suggest {
  private list: HTMLElement | null = null;
  private options: HTMLElement[] = [];
  private items: Suggestion[] = [];
  private active = -1;
  private readonly id = 'sug-' + ++uid;

  /**
   * `host` is where the list is put (positioned by the caller's CSS next to `input`); `offer` gives the choices for what is
   * typed (it filters and bounds); `onChoose` runs after the field got the value.
   */
  constructor(
    private readonly input: HTMLInputElement,
    private readonly host: HTMLElement,
    private readonly offer: (filter: string) => Suggestion[],
    private readonly label: string,
    private readonly onChoose: (value: string, item: Suggestion) => void,
  ) {
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-expanded', 'false');
    input.setAttribute('aria-controls', this.id);
    input.addEventListener('input', () => this.show());
  }

  get isOpen(): boolean {
    return !!this.list;
  }

  /** Show the choices for the field's text (nothing to offer: no list). */
  show(): void {
    this.items = this.offer(this.input.value).slice(0, SUGGEST_MAX);
    if (!this.items.length) {
      this.close();
      return;
    }
    const doc = this.input.ownerDocument;
    const was = this.list;
    const list = el(doc, 'ul', { id: this.id, class: 'rs-suggest', role: 'listbox', 'aria-label': this.label });
    this.options = this.items.map((it, k) => {
      const o = el(doc, 'li', { id: `${this.id}-${k}`, role: 'option', class: 'rs-sug', 'aria-selected': 'false' }, [el(doc, 'span', { class: 'rs-sug-value' }, [it.value]), it.detail ? el(doc, 'span', { class: 'rs-sug-detail' }, [' · ' + it.detail]) : null]);
      o.addEventListener('click', () => this.choose(k));
      return o;
    });
    for (const o of this.options) list.appendChild(o);
    // a press on the list keeps the focus in the field (no blur: the list stays until a choice)
    list.addEventListener('pointerdown', (e) => e.preventDefault());
    list.addEventListener('mousedown', (e) => e.preventDefault());
    if (was && was.parentNode) was.parentNode.replaceChild(list, was);
    else this.host.appendChild(list);
    this.list = list;
    this.active = -1;
    this.input.setAttribute('aria-expanded', 'true');
    this.input.removeAttribute('aria-activedescendant');
  }

  /** Make the first option the active one (what Enter picks after the person typed to filter). */
  activateFirst(): void {
    if (this.options.length) this.mark(0);
  }

  /** Make the option with this value the active one (the list opened on a field that already has a value). */
  activate(value: string): void {
    const k = this.items.findIndex((it) => it.value === value);
    if (k >= 0) this.mark(k);
  }

  close(): void {
    if (this.list && this.list.parentNode) this.list.parentNode.removeChild(this.list);
    this.list = null;
    this.options = [];
    this.active = -1;
    this.input.setAttribute('aria-expanded', 'false');
    this.input.removeAttribute('aria-activedescendant');
  }

  private mark(k: number): void {
    this.active = k;
    this.options.forEach((o, j) => o.setAttribute('aria-selected', j === k ? 'true' : 'false'));
    if (k >= 0) {
      this.input.setAttribute('aria-activedescendant', this.options[k].id);
      if (typeof this.options[k].scrollIntoView === 'function') this.options[k].scrollIntoView({ block: 'nearest' });
    } else this.input.removeAttribute('aria-activedescendant');
  }

  private choose(k: number): void {
    const it = this.items[k];
    this.close();
    if (!it) return;
    this.input.value = it.value;
    this.onChoose(it.value, it);
  }

  /** A key typed in the field: true when the list used it (the caller then does nothing else with it). */
  key(e: KeyboardEvent): boolean {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!this.list) this.show();
      if (!this.list) return false;
      const n = this.options.length;
      this.mark(e.key === 'ArrowDown' ? (this.active + 1) % n : (this.active - 1 + n) % n);
      return true;
    }
    if (e.key === 'Enter' && this.list && this.active >= 0) {
      this.choose(this.active);
      return true;
    }
    if (e.key === 'Escape' && this.list) {
      this.close();
      return true;
    }
    return false;
  }
}
