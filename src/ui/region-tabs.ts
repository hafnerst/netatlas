/**
 * One region at a time (D16, A11Y-6a). In a short window (560 CSS px high or
 * less) or a narrow one (720 px wide or less), which is also what a 200 %
 * zoom makes of a laptop screen, the Edit workspace shows the diagram, the
 * Objects list and the Inspector one at a time, with a tab strip
 * "Diagram | Objects | Inspector" above them: each gets the whole space
 * instead of three slivers. The tab strip follows the narrow simulation's
 * (`#sim-paneltabs`): one Tab stop, ← → Home End move and show, the tab
 * shown is the one selected.
 *
 * The switch is a media query's `change` event, and the workspace and the
 * model's state are watched on `<body>` (a MutationObserver): no timer.
 * The stylesheet does the layout from `body[data-regions="one"]` and
 * `body[data-region]` (block `ux2-regions`); Analyze, Simulate and
 * Experiments keep their own narrow layouts, so the strip is shown only
 * while a model is open in the Edit workspace.
 *
 * Selecting an object keeps the region (the diagram or the list stays in
 * front); an **Edit** button beside the tabs, naming the selection, goes to
 * the Inspector. A command that works in another region shows it first
 * (`reveal`): Find shows the diagram, the Objects filter the list, a new
 * entry or an issue's field the Inspector.
 */
import { el } from './dom';

export type Region = 'diagram' | 'objects' | 'inspector';

/**
 * The window is small enough for one region at a time: 640 px of height or less (R2-21: at 800×600, and on a 1024×600
 * netbook, the panels stacked left the diagram 290 px), or 720 px of width or less.
 */
export const ONE_REGION_QUERY = '(max-height: 640px), (max-width: 720px)';

const ORDER: Region[] = ['diagram', 'objects', 'inspector'];
const PANEL: { [r in Region]: string } = { diagram: 'canvas-wrap', objects: 'outline', inspector: 'side' };
const LABEL: { [r in Region]: string } = { diagram: 'Diagram', objects: 'Objects', inspector: 'Inspector' };

export interface RegionHost {
  /** the selected object's name, for the Edit button; null: nothing selected */
  selectedName(): string | null;
  /** a region was brought to the front (the Inspector's tabs lay themselves out again, the diagram its marks) */
  shown(r: Region): void;
  /** Edit: the selected object's form in the Inspector, with the focus there */
  edit(): void;
}

export class RegionTabs {
  /** the region in front (also while the window is large, for when it gets small again) */
  private cur: Region = 'diagram';
  readonly bar: HTMLElement;
  private list: HTMLElement;
  private editBtn: HTMLButtonElement;
  private mq: MediaQueryList | null;

  constructor(
    private doc: Document,
    private host: RegionHost,
  ) {
    const tabs = ORDER.map((r) => el(doc, 'button', { type: 'button', role: 'tab', id: 'rt-' + r, 'data-region': r, 'aria-controls': PANEL[r], 'aria-selected': 'false', tabindex: '-1' }, [LABEL[r]]));
    this.list = el(doc, 'div', { id: 'region-tabs', class: 'region-tabs', role: 'tablist', 'aria-label': 'Regions' }, tabs);
    this.editBtn = el(doc, 'button', { type: 'button', id: 'region-edit', class: 'region-edit', hidden: '' }, ['Edit']) as HTMLButtonElement;
    this.bar = el(doc, 'div', { id: 'region-bar', class: 'region-bar', hidden: '' }, [this.list, this.editBtn]);
    const main = doc.querySelector('main') as HTMLElement;
    main.insertBefore(this.bar, main.firstChild);
    const win = doc.defaultView;
    this.mq = win && typeof win.matchMedia === 'function' ? win.matchMedia(ONE_REGION_QUERY) : null;
    this.wire();
    this.sync();
  }

  /** Is the one-region layout in effect now (a small window, a model open, the Edit workspace)? */
  on(): boolean {
    const b = this.doc.body;
    return !!this.mq && this.mq.matches && b.getAttribute('data-state') === 'loaded' && !b.hasAttribute('data-panels');
  }

  /** The region in front. */
  current(): Region {
    return this.cur;
  }

  /** Bring a region to the front; with `focus`, its tab takes the keyboard focus. */
  show(r: Region, focus = false): void {
    const was = this.cur;
    this.cur = r;
    this.sync();
    if (focus) (this.doc.getElementById('rt-' + r) as HTMLElement).focus();
    if (was !== r && this.on()) {
      // the list shows the selected entry, as it would have if it had been in view when it was selected
      if (r === 'objects') {
        const row = this.doc.querySelector('#outline-body .ol-item.active') as HTMLElement | null;
        if (row && typeof row.scrollIntoView === 'function') row.scrollIntoView({ block: 'nearest' });
      }
      this.host.shown(r);
    }
  }

  /**
   * A command is about to work in a region (Find in the diagram, a field of
   * the Inspector …): bring it to the front, so that what it shows, and
   * what it gives the focus, can be seen. Nothing happens in a large window.
   */
  reveal(r: Region): void {
    if (this.on() && this.cur !== r) this.show(r);
  }

  /** Lay out the strip for the window, the workspace and the selection as they are now. */
  sync(): void {
    const body = this.doc.body;
    const small = !!this.mq && this.mq.matches;
    if (small) body.setAttribute('data-regions', 'one');
    else body.removeAttribute('data-regions');
    if (body.getAttribute('data-region') !== this.cur) body.setAttribute('data-region', this.cur);
    const on = this.on();
    if (this.bar.hidden === on) this.bar.hidden = !on;
    for (const r of ORDER) {
      const b = this.doc.getElementById('rt-' + r) as HTMLElement;
      const sel = r === this.cur;
      if (b.getAttribute('aria-selected') !== String(sel)) b.setAttribute('aria-selected', String(sel));
      b.tabIndex = sel ? 0 : -1;
    }
    const name = on && this.cur !== 'inspector' ? this.host.selectedName() : null;
    this.editBtn.hidden = !name;
    if (name) {
      const text = 'Edit ' + name;
      if (this.editBtn.textContent !== text) this.editBtn.textContent = text;
      this.editBtn.title = `Edit ${name} in the Inspector`;
    }
  }

  private wire(): void {
    const doc = this.doc;
    this.list.addEventListener('click', (e) => {
      const b = (e.target as Element).closest('[role="tab"]');
      if (b) this.show(b.getAttribute('data-region') as Region, true);
    });
    this.list.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') return;
      e.preventDefault();
      // (an arrow never pans the diagram from here)
      e.stopPropagation();
      const i = ORDER.indexOf(this.cur);
      const n = ORDER.length;
      this.show(ORDER[e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : (i + (e.key === 'ArrowRight' ? 1 : n - 1)) % n], true);
    });
    this.editBtn.addEventListener('click', () => {
      this.show('inspector');
      this.host.edit();
    });
    if (this.mq) {
      this.mq.addEventListener('change', () => {
        // entering the layout: the region that has the keyboard focus stays in front (else the one last chosen)
        if (this.mq && this.mq.matches) {
          const a = doc.activeElement;
          const holder = ORDER.find((r) => !!a && (doc.getElementById(PANEL[r]) as HTMLElement).contains(a));
          if (holder) this.cur = holder;
        }
        this.sync();
      });
    }
    // a model opened or closed, a workspace entered or left
    const win = doc.defaultView as (Window & typeof globalThis) | null;
    if (win && typeof win.MutationObserver === 'function') new win.MutationObserver(() => this.sync()).observe(doc.body, { attributes: true, attributeFilter: ['data-state', 'data-panels'] });
  }
}
