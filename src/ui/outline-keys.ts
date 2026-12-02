/**
 * The Objects list from the keyboard (A11Y-4). Each section is one Tab stop: its heading toggle and its rows form a
 * group with a roving tabindex, so Tab crosses a section in one step however many objects it lists (its "+ Add" stays
 * a stop of its own). Inside a section:
 *
 *   Up / Down        the previous / next row (the heading counts as the first); Home / End: the first / last
 *   Left / Right     on the heading: fold / unfold the section (Right on an open one: its first row);
 *                    on a row: back to the heading
 *   Enter / Space    select (the row is a button)
 *   Delete           delete the object (asks first; can be undone), as its Delete button does
 *   Ctrl+D (⌘D)      duplicate it, as its Duplicate button does
 *   Shift+F10, Menu  its quick actions: the focus goes to them; Left / Right between them, Esc back to the row
 *
 * The quick actions leave the Tab order (tabindex -1): they stay on the row, shown on hover, on the focused row and,
 * on a touch screen, on the selected one (styles.css). The keys are described once per section, on its list. The
 * letters stay the application's shortcuts (P, L, C …): there is no type-ahead here, the Objects filter finds by name.
 * Nothing here re-arms a timer; the handlers act on the event alone.
 */

/** where the keys are described (aria-describedby of each section's list) */
export const OUTLINE_KEYS_ID = 'ol-keys-hint';
export const OUTLINE_KEYS_TEXT = 'Up and Down move between the objects, Enter selects, Delete deletes, Control+D duplicates, Shift+F10 shows the actions.';

/** the members of a section's roving group: its heading toggle, then its rows */
export function rovingItems(sec: Element): HTMLElement[] {
  return Array.from(sec.querySelectorAll('.ol-toggle, .ol-item')) as HTMLElement[];
}

/** what identifies a member across re-renders: "fold" for the heading, else the row's index */
function keyOf(e: Element): string {
  return e.classList.contains('ol-toggle') ? 'fold' : e.getAttribute('data-index') || '';
}

/**
 * After a render of the outline: one Tab stop per section (the member that last had the focus in it, else the selected
 * row, else the heading); the quick actions out of the Tab order; each list named and described.
 */
export function applyRoving(box: HTMLElement, last: Map<string, string>): void {
  const doc = box.ownerDocument;
  let hint = doc.getElementById(OUTLINE_KEYS_ID);
  if (!hint || !box.contains(hint)) {
    hint = doc.createElement('span');
    hint.id = OUTLINE_KEYS_ID;
    hint.hidden = true;
    hint.textContent = OUTLINE_KEYS_TEXT;
    box.appendChild(hint);
  }
  const secs = box.querySelectorAll('[data-section]');
  for (let i = 0; i < secs.length; i++) {
    const sec = secs[i];
    const kind = sec.getAttribute('data-section') || '';
    const items = rovingItems(sec);
    const want = last.get(kind);
    const stop = (want !== undefined && items.find((e) => keyOf(e) === want)) || (sec.querySelector('.ol-item[aria-current="true"]') as HTMLElement | null) || items[0];
    for (const e of items) e.tabIndex = e === stop ? 0 : -1;
    const quick = sec.querySelectorAll('.ol-quick button');
    for (let j = 0; j < quick.length; j++) (quick[j] as HTMLElement).tabIndex = -1;
    const list = sec.querySelector('.ol-list');
    const title = sec.querySelector('.ol-title');
    if (list) {
      list.setAttribute('role', 'group');
      if (title) list.setAttribute('aria-label', (title.textContent || '').replace(/\s*\(\d+\)$/, ''));
      list.setAttribute('aria-describedby', OUTLINE_KEYS_ID);
    }
  }
}

/** A member of a section got the focus (by any means): it becomes the section's Tab stop. */
export function rovingFocus(t: Element, last: Map<string, string>): void {
  const m = t.closest('.ol-toggle, .ol-item');
  const sec = m && m.closest('[data-section]');
  if (!m || !sec) return;
  for (const e of rovingItems(sec)) e.tabIndex = e === m ? 0 : -1;
  last.set(sec.getAttribute('data-section') || '', keyOf(m));
}

/**
 * A key in the outline. `act` presses one of its buttons the way a click does (commit, confirm, undo). Returns true
 * when the key was handled here (the caller stops it: an arrow would otherwise pan the diagram, Esc clear the selection).
 */
export function outlineKey(e: KeyboardEvent, act: (b: HTMLElement) => void): boolean {
  const t = e.target as HTMLElement;
  if (!t || !t.closest) return false;
  const mod = e.ctrlKey || e.metaKey;
  // the quick actions of a row, reached with Shift+F10
  const quick = t.closest('.ol-quick');
  if (quick && !e.altKey && !mod) {
    const btns = Array.from(quick.querySelectorAll('button')) as HTMLElement[];
    const at = btns.indexOf(t);
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      const step = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1;
      const to = btns[(at + step + btns.length) % btns.length];
      if (to) to.focus();
      return true;
    }
    if (e.key === 'Escape') {
      const row = quick.closest('.ol-row');
      const item = row && (row.querySelector('.ol-item') as HTMLElement | null);
      if (item) item.focus();
      return true;
    }
    return false;
  }
  const m = t.closest('.ol-toggle, .ol-item') as HTMLElement | null;
  const sec = m && m.closest('[data-section]');
  if (!m || !sec || e.altKey) return false;
  const items = rovingItems(sec);
  const at = items.indexOf(m);
  const heading = m.classList.contains('ol-toggle');
  const go = (i: number): boolean => {
    const to = items[Math.max(0, Math.min(items.length - 1, i))];
    if (to) to.focus();
    return true;
  };
  const row = heading ? null : m.closest('.ol-row');
  const quickBtn = (a: string): HTMLButtonElement | null => (row ? (row.querySelector(`.ol-quick [data-act="${a}"]`) as HTMLButtonElement | null) : null);
  // Ctrl+D / ⌘D: duplicate (the browser's bookmark shortcut does not apply here)
  if (mod && !e.shiftKey && e.key.toLowerCase() === 'd' && row) {
    const b = quickBtn('dup-entity');
    if (b && !b.disabled) {
      b.focus();
      act(b);
    }
    return true;
  }
  if (mod) return false;
  switch (e.key) {
    case 'ArrowDown':
      return go(at + 1);
    case 'ArrowUp':
      return go(at - 1);
    case 'Home':
      return go(0);
    case 'End':
      return go(items.length - 1);
    case 'ArrowLeft':
      if (!heading) return go(0);
      if (m.getAttribute('aria-expanded') === 'true') act(m);
      return true;
    case 'ArrowRight':
      if (heading && m.getAttribute('aria-expanded') === 'false') act(m);
      else if (heading) go(1);
      return true;
    case 'Delete': {
      const b = quickBtn('del-entity');
      if (!row) return false;
      if (b && !b.disabled) {
        b.focus();
        act(b);
      }
      return true;
    }
    case 'F10':
    case 'ContextMenu': {
      if (e.key === 'F10' && !e.shiftKey) return false;
      const first = row && (row.querySelector('.ol-quick button:not(:disabled)') as HTMLElement | null);
      if (first) first.focus();
      return !!row;
    }
  }
  return false;
}
