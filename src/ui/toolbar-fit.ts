/**
 * The one-line header (ux-toolbar). The header never wraps. A controller picks
 * the lowest collapse level whose parts fit the header's measured width, and
 * sets it as `data-tb` on the header. It moves the existing DOM, never rebuilds
 * it, so every id, data-command and aria attribute survives:
 *
 *   0  everything inline (the brand's name and the Filters row adapt by
 *      themselves: levels 1 and 2 of the design are the CSS container rule and
 *      App.layoutFilters)
 *   3  the Auto-arrange buttons move into an "Arrange: <strategy> ▾" popover
 *   4  the Filters group moves into one "Filters ▾" popover
 *   5  Export, Find, Help and Edit move into the "⋯" menu
 *   6  File, Analyze and Simulate move into it too: one "☰ Menu" button
 *   7  below 600 px: Undo/Redo and Auto-arrange move into it as well, so the
 *      theme switch (always visible, at the right end) still fits at 390 px
 *
 * No timer: it runs on window resize and when the App says the content
 * changed (a model opened, a filter label changed).
 */

export const MAX_LEVEL = 7;
/** The levels that are built, in order (1 and 2 are continuous, see above). */
const LEVELS = [0, 3, 4, 5, 6, 7];

export interface ToolbarFitHost {
  /** Close every toolbar menu (and with it the overflow menu). */
  closeMenus(): void;
  /** Re-run the Filters row's own fitting after a level change. */
  layoutFilters(): void;
  /** Close the device and type panels and the "more filters" panel (they sit inside the Filters group). */
  closeFilterPanels(): void;
}

function visible(el: HTMLElement): boolean {
  return el.offsetWidth > 0 || el.offsetHeight > 0 || el.getClientRects().length > 0;
}

/** A popover: a button that shows a panel with controls (non-modal dialog). Closes on Esc, outside press and focus leaving. */
export class Popover {
  constructor(
    doc: Document,
    readonly btn: HTMLButtonElement,
    readonly panel: HTMLElement,
    private readonly beforeOpen: () => void,
    private readonly keepInWindow: (p: HTMLElement) => void,
    private readonly afterToggle: () => void = () => undefined,
  ) {
    btn.addEventListener('click', (e) => this.set(panel.hidden, (e as MouseEvent).detail === 0));
    btn.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        this.set(true, true);
      } else if (e.key === 'Escape' && !panel.hidden) {
        e.preventDefault();
        e.stopPropagation();
        this.set(false);
      }
    });
    panel.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        // an inner panel (Devices, Types) closes itself first and stops the event
        e.preventDefault();
        e.stopPropagation();
        this.set(false);
        btn.focus();
      }
    });
    // focus leaving the popover (Tab or a click elsewhere that takes the focus) closes it; the state stays
    const wrap = btn.parentElement as HTMLElement;
    wrap.addEventListener('focusout', (e) => {
      if (panel.hidden) return;
      const to = (e as FocusEvent).relatedTarget as Node | null;
      if (to && !wrap.contains(to)) this.set(false);
    });
    doc.addEventListener('pointerdown', (e) => {
      if (!panel.hidden && !(e.target as Element).closest('#' + (wrap.id || 'no-such-wrap'))) this.set(false);
    });
  }

  get isOpen(): boolean {
    return !this.panel.hidden;
  }

  set(open: boolean, focus = false): void {
    const show = open && !this.btn.disabled && this.btn.offsetWidth > 0;
    if (show) this.beforeOpen();
    this.panel.hidden = !show;
    this.btn.setAttribute('aria-expanded', show ? 'true' : 'false');
    this.btn.classList.toggle('active', show);
    if (show) {
      this.keepInWindow(this.panel);
      if (focus) {
        const first = this.panel.querySelector('button:not(:disabled), input:not(:disabled)') as HTMLElement | null;
        if (first) first.focus();
      }
    }
    this.afterToggle();
  }
}

export class ToolbarFit {
  level = 0;
  private readonly header: HTMLElement;
  private readonly menuWraps: HTMLElement[];
  private readonly overflowWrap: HTMLElement;
  private readonly overflowBtn: HTMLButtonElement;
  private readonly overflowPanel: HTMLElement;
  private readonly arrangeBtns: HTMLElement;
  private readonly arrangeGroup: HTMLElement;
  private readonly arrangeStatus: HTMLElement;
  private readonly arrangeWrap: HTMLElement;
  private readonly undoGroup: HTMLElement;
  private readonly viewGroup: HTMLElement;
  private readonly filtersGroup: HTMLElement;
  private readonly filtersSlot: HTMLElement;
  private readonly filtersPopWrap: HTMLElement;
  readonly arrangePop: Popover;
  readonly filtersPop: Popover;
  private readonly need = new Map<number, number>();
  private running = false;
  private band = -1;
  /** A level held by a test (the Filters row can only be tried at level 0); null: chosen by the width. */
  private pinned: number | null = null;

  constructor(
    private readonly doc: Document,
    private readonly host: ToolbarFitHost,
    keepInWindow: (p: HTMLElement) => void,
  ) {
    const q = (id: string): HTMLElement => doc.getElementById(id) as HTMLElement;
    this.header = doc.querySelector('header.topbar') as HTMLElement;
    this.menuWraps = Array.prototype.slice.call(this.header.querySelectorAll(':scope > .menu-wrap:not(.overflow-wrap):not(.arrange-menu-wrap):not(.filters-pop-wrap)')) as HTMLElement[];
    this.overflowWrap = q('overflow-wrap');
    this.overflowBtn = q('overflow-btn') as HTMLButtonElement;
    this.overflowPanel = q('overflow-menu');
    this.arrangeGroup = q('arrange-group');
    this.arrangeBtns = this.arrangeGroup.querySelector('.arrange-btns') as HTMLElement;
    this.arrangeStatus = q('arrange-status');
    this.arrangeWrap = q('arrange-menu-wrap');
    this.undoGroup = q('btn-undo').parentElement as HTMLElement;
    this.viewGroup = q('view-group');
    this.filtersGroup = q('filters-group');
    this.filtersSlot = q('filters-slot');
    this.filtersPopWrap = q('filters-pop-wrap');
    const closeOthers = (except: Popover | null): void => {
      host.closeMenus();
      host.closeFilterPanels();
      if (except !== this.arrangePop) this.arrangePop.set(false);
      if (except !== this.filtersPop) this.filtersPop.set(false);
    };
    this.arrangePop = new Popover(doc, q('arrange-menu-btn') as HTMLButtonElement, q('arrange-pop'), () => closeOthers(this.arrangePop), keepInWindow);
    this.filtersPop = new Popover(doc, q('filters-pop-btn') as HTMLButtonElement, q('filters-pop'), () => closeOthers(this.filtersPop), keepInWindow);
    // choosing a strategy closes its popover and keeps the focus on its button
    q('arrange-pop').addEventListener('click', (e) => {
      if ((e.target as Element).closest('.arrange-btn')) {
        this.arrangePop.set(false);
        this.arrangePop.btn.focus();
      }
    });
    // the arrangement label follows the pressed strategy
    const label = (): void => this.updateArrangeLabel();
    if (this.doc.defaultView && (this.doc.defaultView as Window & { MutationObserver?: typeof MutationObserver }).MutationObserver) {
      const MO = (this.doc.defaultView as Window & { MutationObserver: typeof MutationObserver }).MutationObserver;
      new MO(label).observe(this.arrangeBtns, { subtree: true, attributes: true, attributeFilter: ['class', 'aria-pressed', 'disabled'] });
    }
    this.header.setAttribute('data-tb', '0');
  }

  /** The popovers close when a toolbar menu opens; the one that holds `keep` (a panel opening inside it) stays. */
  closePopovers(keep: Node | null = null): void {
    for (const p of [this.arrangePop, this.filtersPop]) if (!(keep && p.panel.contains(keep))) p.set(false);
  }

  /** "Arrange: Compact" – the strategy the view is arranged with, or "auto" when it matches none. */
  updateArrangeLabel(): void {
    const cur = this.arrangeBtns.querySelector('.arrange-btn.current') as HTMLElement | null;
    const text = cur ? (cur.textContent || '').trim() : 'not set';
    const label = this.doc.getElementById('arrange-menu-label') as HTMLElement;
    if (label.textContent !== text) {
      label.textContent = text;
      // the button's width changed ("Default" -> "Structured"): choose the level again
      this.invalidate();
      this.layout();
    }
    const btn = this.arrangePop.btn;
    btn.disabled = (this.arrangeBtns.querySelector('.arrange-btn:not(:disabled)') === null && !cur) || !this.arrangeGroup.hasAttribute('data-status');
    btn.setAttribute('aria-label', `Auto-arrange: ${text}`);
    btn.title = 'Arrange the diagram automatically. Now: ' + text;
  }

  /** The sum of the header's visible parts: what it needs at the level now set. */
  private contentWidth(): number {
    const cs = this.doc.defaultView!.getComputedStyle(this.header);
    const gap = parseFloat(cs.columnGap) || 8;
    let sum = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
    let n = 0;
    for (const c of Array.prototype.slice.call(this.header.children) as HTMLElement[]) {
      if (!visible(c)) continue;
      let w = c.getBoundingClientRect().width;
      // the filters slot takes the rest of the row: it needs its own minimum
      if (c === this.filtersSlot) w = parseFloat(c.style.minWidth) || 0;
      sum += w;
      n++;
    }
    return sum + gap * Math.max(0, n - 1);
  }

  /** Put each item in its home, keeping their order; an item already in place is not touched. */
  private moveInOrder(items: HTMLElement[], home: (el: HTMLElement) => HTMLElement, tail: (h: HTMLElement) => Node | null): void {
    for (let i = items.length - 1; i >= 0; i--) {
      const el = items[i];
      const h = home(el);
      const next = items.slice(i + 1).find((x) => home(x) === h);
      const before = next || tail(h);
      if (el.parentElement === h && el.nextSibling !== undefined && (before ? el.nextElementSibling === before : !el.nextElementSibling)) continue;
      h.insertBefore(el, before);
    }
  }

  /** Move the existing parts to where `level` puts them (only what changes place). */
  private apply(level: number): void {
    const active = this.doc.activeElement as HTMLElement | null;
    const prev = this.level;
    this.level = level;
    this.header.setAttribute('data-tb', String(level));
    this.header.classList.remove('tb-lv0', 'tb-lv3', 'tb-lv4', 'tb-lv5', 'tb-lv6', 'tb-lv7');
    this.header.classList.add('tb-lv' + level);
    // Arrange: buttons inline, or in the popover
    const arrangeIn = level >= 3 && level < 7 ? this.arrangePop.panel : this.arrangeGroup;
    if (this.arrangeBtns.parentElement !== arrangeIn) {
      if (level >= 3) arrangeIn.appendChild(this.arrangeBtns);
      else this.arrangeGroup.insertBefore(this.arrangeBtns, this.arrangeStatus);
    }
    this.arrangeWrap.hidden = level < 3 || level >= 7;
    // Filters: the group in its slot, or in the popover
    const filtersIn = level >= 4 ? this.filtersPop.panel : this.filtersSlot;
    if (this.filtersGroup.parentElement !== filtersIn) filtersIn.appendChild(this.filtersGroup);
    this.filtersPopWrap.hidden = level < 4;
    this.filtersSlot.hidden = level >= 4;
    // menus: which of them live in the overflow menu
    const inOverflow = new Set<HTMLElement>();
    if (level >= 5) for (const w of this.menuWraps) if (level >= 6 || w.querySelector('#export-btn, #find-btn, #help-btn, #edit-btn')) inOverflow.add(w);
    this.overflowWrap.hidden = level < 5;
    this.moveInOrder(
      this.menuWraps,
      (w) => (inOverflow.has(w) ? this.overflowPanel : this.header),
      (h) => (h === this.header ? this.overflowWrap : null),
    );
    for (const w of this.menuWraps) {
      const b = w.querySelector(':scope > .menu-btn') as HTMLElement;
      if (inOverflow.has(w)) b.setAttribute('role', 'menuitem');
      else b.removeAttribute('role');
    }
    // level 7: Undo/Redo and the Auto-arrange group sit at the end of the overflow menu
    if (level >= 7) {
      for (const g of [this.undoGroup, this.arrangeGroup]) if (g.parentElement !== this.overflowPanel) this.overflowPanel.appendChild(g);
    } else {
      if (this.undoGroup.parentElement !== this.header) this.header.insertBefore(this.undoGroup, this.viewGroup);
      if (this.arrangeGroup.parentElement !== this.header) this.header.insertBefore(this.arrangeGroup, this.filtersSlot);
    }
    this.overflowBtn.setAttribute('aria-label', level >= 6 ? 'Menu' : 'More tools');
    this.overflowBtn.title = level >= 6 ? 'Menu: File, Export, Find, Analyze, Simulate, Help and Edit' : 'More tools: Export, Find, Help and Edit';
    if (prev !== level) {
      this.host.closeMenus();
      this.arrangePop.set(false);
      this.filtersPop.set(false);
      this.host.closeFilterPanels();
    }
    this.host.layoutFilters();
    this.updateArrangeLabel();
    // a part that held the focus moved: the focus goes to what replaced it
    if (active && active !== this.doc.activeElement && this.doc.contains(active)) {
      if (visible(active)) active.focus();
      else if (this.overflowPanel.contains(active) || this.menuWraps.some((w) => w.contains(active))) {
        if (!this.overflowWrap.hidden) this.overflowBtn.focus();
      } else if (this.arrangeBtns.contains(active)) {
        if (!this.arrangeWrap.hidden) this.arrangePop.btn.focus();
      } else if (this.filtersGroup.contains(active) && !this.filtersPopWrap.hidden) this.filtersPop.btn.focus();
    }
  }

  /** Hold the header at a level (self-test only), or with null let the width choose again. */
  pin(level: number | null): void {
    this.pinned = level;
    this.layout();
  }

  /** Forget what was measured (the content changed: a model opened, a font loaded, the zoom changed). */
  invalidate(): void {
    this.need.clear();
  }

  /** Choose the level for the header's width now. */
  layout(): void {
    if (this.running || !this.header.clientWidth) return;
    this.running = true;
    try {
      if (this.pinned !== null) {
        this.apply(this.pinned);
        return;
      }
      const cw = (): number => this.header.clientWidth + 0.5;
      // (styles.css changes the parts' own widths at these header widths: what was measured on the other side does not hold)
      const band = [700, 1500, 1700].filter((x) => this.header.clientWidth > x).length;
      if (band !== this.band) this.need.clear();
      this.band = band;
      let at = LEVELS.indexOf(this.level);
      if (at < 0) at = 0;
      this.apply(LEVELS[at]);
      this.need.set(LEVELS[at], this.contentWidth());
      while (at < LEVELS.length - 1 && (this.need.get(LEVELS[at]) as number) > cw()) {
        at++;
        this.apply(LEVELS[at]);
        this.need.set(LEVELS[at], this.contentWidth());
      }
      while (at > 0) {
        const known = this.need.get(LEVELS[at - 1]);
        if (known !== undefined && known > cw()) break;
        this.apply(LEVELS[at - 1]);
        const n = this.contentWidth();
        this.need.set(LEVELS[at - 1], n);
        if (n > cw()) {
          this.apply(LEVELS[at]);
          break;
        }
        at--;
      }
    } finally {
      this.running = false;
    }
  }
}
