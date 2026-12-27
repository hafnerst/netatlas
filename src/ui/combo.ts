/**
 * A text field with its known values in a list: an ARIA 1.2 combobox. One click opens the list with every choice, whatever
 * the field holds; typing filters it; ↑ ↓ move, Enter or a press chooses, Esc closes. Any other value may still be typed.
 * It takes the place of <datalist>, which a browser opens only on a second click and then filters by the field's value.
 * (The ruleset grid's cells have their own list, ui/suggest.ts; an empty documentation link field too, ui/doc-links.ts.)
 */
import { el } from './dom';

export interface ComboChoice {
  value: string;
  /** what the list shows (without one: the value) */
  text?: string;
  /** a heading over the choices of one kind */
  group?: string;
  /** a dimmer remark beside it: what it is, how often it is used */
  note?: string;
}

export interface ComboOptions {
  /** the list's accessible name ("speeds", "VRFs of the model") */
  what: string;
  /** the choices for what is typed; '' asks for all of them */
  choices: (typed: string) => ComboChoice[];
  /** the line shown when nothing fits what is typed (without one the list closes) */
  empty?: (typed: string) => string;
  /** the ▾ at the field's end (default: shown) */
  button?: boolean;
}

/** The most choices drawn at once: a model can have thousands of ends. */
export const COMBO_MAX = 100;

let uid = 0;

/** The choices that contain what is typed, in their order ('' : all); with `notes`, then those whose remark contains it. */
export function comboMatches(all: readonly ComboChoice[], typed: string, notes = false): ComboChoice[] {
  const q = typed.trim().toLowerCase();
  if (!q) return all.slice();
  const has = (s: string | undefined): boolean => !!s && s.toLowerCase().indexOf(q) >= 0;
  return all.filter((c) => has(c.value)).concat(notes ? all.filter((c) => !has(c.value) && has(c.note)) : []);
}

/** The part of the page in which an element is seen: the window, less what its scrolling containers cut off. */
function seenIn(e: Element): { top: number; bottom: number } {
  const win = e.ownerDocument.defaultView as Window;
  let top = 0;
  let bottom = win.innerHeight;
  for (let p = e.parentElement; p; p = p.parentElement) {
    if (!/auto|scroll|hidden|clip/.test(win.getComputedStyle(p).overflowY)) continue;
    const r = p.getBoundingClientRect();
    top = Math.max(top, r.top);
    bottom = Math.min(bottom, r.bottom);
  }
  return { top, bottom };
}

/**
 * Make `input` a combobox. Returns the control that holds the field and its list; a field that already has a parent keeps
 * its place there. A choice is told as if it were typed and left: an `input` and a `change` event.
 */
export function comboBox(input: HTMLInputElement, o: ComboOptions): HTMLElement {
  const doc = input.ownerDocument;
  const id = 'combo-' + (++uid).toString(36);
  const list = el(doc, 'ul', { id, role: 'listbox', class: 'combo-list', 'aria-label': o.what }) as HTMLUListElement;
  list.hidden = true;
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('aria-controls', id);
  input.setAttribute('autocomplete', 'off');
  let options: HTMLElement[] = [];
  let active = -1;
  let picking = false;

  const close = (): void => {
    list.hidden = true;
    active = -1;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  };
  const pick = (v: string): void => {
    close();
    input.value = v;
    picking = true;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    picking = false;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const mark = (k: number): void => {
    active = k;
    options.forEach((x, j) => x.setAttribute('aria-selected', j === k ? 'true' : 'false'));
    input.setAttribute('aria-activedescendant', options[k].id);
    if (typeof options[k].scrollIntoView === 'function') options[k].scrollIntoView({ block: 'nearest' });
  };
  const show = (all: boolean): void => {
    if (input.disabled || input.readOnly) return;
    const typed = all ? '' : input.value.trim();
    const found = o.choices(typed);
    const none = found.length ? '' : o.empty ? o.empty(typed) : '';
    if (!found.length && !none) return close();
    const now = input.value.trim();
    let group = '';
    let current: HTMLElement | null = null;
    options = [];
    const rows: HTMLElement[] = [];
    for (const c of found.slice(0, COMBO_MAX)) {
      if (c.group && c.group !== group) {
        group = c.group;
        rows.push(el(doc, 'li', { class: 'combo-group', role: 'presentation' }, [group]));
      }
      const li = el(doc, 'li', { role: 'option', id: `${id}-o${options.length}`, 'data-value': c.value, 'aria-selected': 'false', class: 'combo-opt' }, [el(doc, 'span', {}, [c.text || c.value]), c.note ? el(doc, 'span', { class: 'combo-count' }, [` ${c.note}`]) : null]);
      if (now && c.value === now) {
        li.classList.add('combo-now');
        current = li;
      }
      options.push(li);
      rows.push(li);
    }
    if (found.length > COMBO_MAX) rows.push(el(doc, 'li', { class: 'combo-empty', role: 'presentation' }, [`${found.length - COMBO_MAX} more: type to narrow the list`]));
    if (none) rows.push(el(doc, 'li', { class: 'combo-empty', role: 'presentation' }, [none]));
    while (list.firstChild) list.removeChild(list.firstChild);
    for (const r of rows) list.appendChild(r);
    active = -1;
    input.removeAttribute('aria-activedescendant');
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    // above the field when there is more room than below it; else brought into view
    list.classList.remove('up');
    const at = input.getBoundingClientRect();
    const seen = seenIn(list);
    const tall = list.offsetHeight + 4;
    if (seen.bottom - at.bottom < tall && at.top - seen.top > tall) list.classList.add('up');
    else if (seen.bottom - at.bottom < tall && typeof list.scrollIntoView === 'function') list.scrollIntoView({ block: 'nearest' });
    if (current) list.scrollTop = Math.max(0, (current as HTMLElement).offsetTop - list.clientHeight / 2);
  };

  // a press on the list keeps the focus in the field
  list.addEventListener('mousedown', (e) => {
    e.preventDefault();
    const li = (e.target as Element).closest('[role="option"]');
    if (li && e.button === 0) pick(li.getAttribute('data-value') as string);
  });
  input.addEventListener('click', () => {
    if (list.hidden && doc.activeElement === input) show(true);
  });
  input.addEventListener('input', () => {
    if (!picking) show(false);
  });
  input.addEventListener('blur', close);
  input.addEventListener('keydown', (e) => {
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !e.altKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      if (list.hidden) show(true);
      const n = options.length;
      if (!list.hidden && n) mark(e.key === 'ArrowDown' ? (active + 1) % n : (Math.max(active, 0) + n - 1) % n);
    } else if (e.key === 'Enter' && !list.hidden) {
      if (active >= 0) {
        e.preventDefault();
        e.stopPropagation();
        pick(options[active].getAttribute('data-value') as string);
      } else close();
    } else if (e.key === 'Escape' && !list.hidden) {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  });

  const box = el(doc, 'span', { class: 'ctl combo' });
  if (input.parentNode) input.parentNode.replaceChild(box, input);
  box.appendChild(input);
  if (o.button !== false) {
    // ▾: for the pointer (the keyboard has ↓); a second press closes the list
    box.classList.add('combo-any');
    const btn = el(doc, 'button', { type: 'button', class: 'combo-btn', tabindex: '-1', 'aria-hidden': 'true', title: `Show the ${o.what}` }, ['▾']) as HTMLButtonElement;
    btn.disabled = input.disabled;
    btn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      const open = !list.hidden;
      input.focus();
      if (open) close();
      else show(true);
    });
    box.appendChild(btn);
  }
  box.appendChild(list);
  return box;
}
