/**
 * The Device view: a pop-up over the diagram that shows one device, large, with everything the model says about
 * it, and its neighbours around it (Physical: its cables and interconnects; Logical: its relations), each with
 * the address it has on that connection (analysis/device-neighbours.ts, drawn by diagram/device-view.ts).
 *
 * It is the page's modal dialog (ui/dialogs.ts showDialog): the focus stays in it, Esc and × close it, and the
 * focus returns to where it was. Read-only: nothing of the model, the diagram's selection, view or saved views
 * changes while it is open. A neighbour's card (a click, Enter or Space) puts that device in the middle; Back
 * returns along a history kept in the pop-up. "Show in diagram" closes it and selects the device in the middle;
 * "Save picture ▾" saves the drawing as a PNG or SVG through the main picture export's path (App).
 */
import { deviceViewFacts } from '../analysis/device-neighbours';
import { NARROW, deviceViewScene } from '../diagram/device-view';
import type { Model } from '../model/types';
import { showDialog } from './dialogs';
import { el, mount } from './dom';

export type DeviceViewMode = 'physical' | 'logical';

/** What the pop-up needs from the application. */
export interface DeviceViewHost {
  /** the model on screen (null: none) */
  model(): Model | null;
  /** the diagram's view, the one the pop-up starts on */
  view(): DeviceViewMode;
  /** select the device in the diagram (Show in diagram), after the pop-up closed */
  showInDiagram(device: string): void;
  /** put the focus back on the diagram, when what had it is gone */
  restoreFocus(): void;
  /** save the drawing (the pop-up's SVG) as a picture of `device` in `view` (the main export's path) */
  savePicture(drawn: SVGSVGElement, device: string, view: DeviceViewMode, format: 'png' | 'svg'): Promise<boolean>;
}

export class DeviceViewDialog {
  private device = '';
  private mode: DeviceViewMode = 'physical';
  private history: string[] = [];
  private pane: HTMLElement | null = null;
  private back: HTMLButtonElement | null = null;
  private switches: HTMLButtonElement[] = [];
  private live: HTMLElement | null = null;
  private narrow: boolean | null = null;
  private open_ = false;
  private saveBtn: HTMLButtonElement | null = null;
  private saveMenu: HTMLElement | null = null;
  private readonly outside = (e: Event): void => {
    if (this.saveMenu && !this.saveMenu.hidden && !this.saveMenu.contains(e.target as Node) && e.target !== this.saveBtn) this.closeSave(false);
  };

  constructor(
    private readonly doc: Document,
    private readonly host: DeviceViewHost,
  ) {}

  get isOpen(): boolean {
    return this.open_;
  }

  /** The device in the middle, and the view, while it is open (for tests). */
  get state(): { device: string; view: DeviceViewMode; history: string[] } | null {
    return this.open_ ? { device: this.device, view: this.mode, history: this.history.slice() } : null;
  }

  /** Open the pop-up on `device`; resolves when it is closed. */
  async open(device: string): Promise<void> {
    const model = this.host.model();
    if (!model || !model.index.devices.has(device) || this.open_) return;
    const from = this.doc.activeElement as HTMLElement | null;
    this.device = device;
    this.mode = this.host.view();
    this.history = [];
    this.narrow = null;
    const d = this.doc;
    this.switches = (['physical', 'logical'] as DeviceViewMode[]).map((m) => {
      const b = el(d, 'button', { type: 'button', class: 'dv-mode', 'data-mode': m, 'aria-pressed': 'false' }, [m === 'physical' ? 'Physical' : 'Logical']) as HTMLButtonElement;
      b.addEventListener('click', () => this.setMode(m));
      return b;
    });
    this.back = el(d, 'button', { type: 'button', class: 'dv-back', title: 'Back to the device shown before' }, ['← Back']) as HTMLButtonElement;
    this.back.addEventListener('click', () => this.goBack());
    this.live = el(d, 'div', { class: 'sr-only', role: 'status', 'aria-live': 'polite' });
    const bar = el(d, 'div', { class: 'dv-bar' }, [this.back, el(d, 'div', { class: 'dv-switch', role: 'group', 'aria-label': 'View' }, this.switches), this.live]);
    const pane = el(d, 'div', { class: 'dv-pane', id: 'dv-pane' });
    this.pane = pane;
    pane.addEventListener('click', (e) => {
      const c = (e.target as Element).closest('.dv-card');
      if (c) this.recentre(c.getAttribute('data-device') || '');
    });
    pane.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const c = (e.target as Element).closest('.dv-card');
      if (!c) return;
      e.preventDefault();
      this.recentre(c.getAttribute('data-device') || '');
    });
    const win = d.defaultView;
    const resized = (): void => {
      if (this.pane && this.narrow !== null && this.isNarrow() !== this.narrow) this.render();
    };
    this.open_ = true;
    if (win) win.addEventListener('resize', resized);
    let value = 'cancel';
    try {
      value = await showDialog(d, {
        title: this.title(),
        body: [bar, pane],
        buttons: [
          { label: 'Show in diagram', value: 'show' },
          { label: 'Close', value: 'cancel' },
        ],
        className: 'dv-dialog',
        closeButton: true,
        focus: '.dv-mode[aria-pressed="true"]',
        ready: (dlg) => {
          // Save picture ▾ in the footer, beside Show in diagram
          const show = dlg.querySelector('.modal-btns [data-value="show"]');
          if (show && show.parentNode) show.parentNode.insertBefore(this.saveControl(), show);
          this.render();
        },
      });
    } finally {
      this.closeSave(false);
      this.open_ = false;
      this.pane = null;
      this.saveBtn = null;
      this.saveMenu = null;
      if (win) win.removeEventListener('resize', resized);
    }
    if (value === 'show') this.host.showInDiagram(this.device);
    else if (from && from.isConnected && from !== d.body) from.focus();
    else this.host.restoreFocus();
  }

  private title(): string {
    const m = this.host.model();
    const dev = m ? m.index.devices.get(this.device) : undefined;
    return `Device view: ${dev ? dev.label || dev.id : this.device}`;
  }

  private isNarrow(): boolean {
    return !!this.pane && this.pane.clientWidth > 0 && this.pane.clientWidth < NARROW;
  }

  /** Draw the device in the middle in the current view; `focusDevice`: the card to put the focus on afterwards. */
  private render(focusDevice?: string): void {
    const pane = this.pane;
    const model = this.host.model();
    if (!pane || !model) return;
    const f = deviceViewFacts(model, this.device, this.mode);
    if (!f) return;
    const width = pane.clientWidth || 1000;
    const scene = deviceViewScene(f, this.mode, width);
    this.narrow = scene.narrow;
    mount(pane, scene.root);
    pane.scrollTop = 0;
    pane.scrollLeft = 0;
    const t = this.doc.getElementById('modal-title');
    if (t) t.textContent = this.title();
    for (const b of this.switches) b.setAttribute('aria-pressed', b.getAttribute('data-mode') === this.mode ? 'true' : 'false');
    if (this.back) {
      this.back.disabled = !this.history.length;
      const prev = this.history.length ? model.index.devices.get(this.history[this.history.length - 1]) : undefined;
      this.back.title = prev ? `Back to ${prev.label || prev.id}` : 'Back to the device shown before (none yet)';
    }
    if (focusDevice) {
      const card = pane.querySelector(`.dv-card[data-device="${cssEscape(this.doc, focusDevice)}"]`) as HTMLElement | null;
      if (card) card.focus();
      else if (this.back && !this.back.disabled) this.back.focus();
    }
  }

  private say(msg: string): void {
    if (this.live && this.live.textContent !== msg) this.live.textContent = msg;
  }

  /** Put a neighbour in the middle; the device that was there goes on the history. */
  private recentre(device: string): void {
    const model = this.host.model();
    if (!device || device === this.device || !model || !model.index.devices.has(device)) return;
    const was = this.device;
    this.history.push(was);
    this.device = device;
    this.render(was);
    this.say(this.title());
  }

  private goBack(): void {
    const prev = this.history.pop();
    if (prev === undefined) return;
    const was = this.device;
    this.device = prev;
    this.render(was);
    // the card of the device left is focused; with none (it is no neighbour in this view), Back keeps the focus
    if (this.doc.activeElement === this.doc.body || (this.back && this.back.disabled && this.doc.activeElement === this.back)) {
      const first = this.pane ? (this.pane.querySelector('.dv-card') as HTMLElement | null) : null;
      const pressed = this.switches.find((b) => b.getAttribute('aria-pressed') === 'true');
      if (first) first.focus();
      else if (pressed) pressed.focus();
    }
    this.say(this.title());
  }

  /**
   * The footer's "Save picture ▾": a menu button with PNG and SVG (the pattern of the senders picker's menus: role
   * menu, ↑ ↓ move, Esc closes it and the focus returns to the button, Tab or a click outside closes it).
   */
  private saveControl(): HTMLElement {
    const d = this.doc;
    const btn = el(d, 'button', { type: 'button', class: 'dv-save-btn', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-controls': 'dv-save-menu', title: 'Save this drawing as a picture: PNG or SVG' }, ['Save picture ▾']) as HTMLButtonElement;
    const menu = el(d, 'div', { class: 'dropdown menu dv-save-menu', id: 'dv-save-menu', role: 'menu', 'aria-label': 'Save picture', hidden: '' });
    for (const [format, label, hint] of [['png', 'PNG', 'an image'], ['svg', 'SVG', 'a vector drawing']] as Array<['png' | 'svg', string, string]>) {
      const item = el(d, 'button', { type: 'button', role: 'menuitem', class: 'dv-save-item', 'data-format': format }, [el(d, 'span', {}, [label]), el(d, 'span', { class: 'mi-hint' }, [hint])]);
      item.addEventListener('click', () => {
        this.closeSave(true);
        void this.save(format);
      });
      menu.appendChild(item);
    }
    btn.addEventListener('click', () => (menu.hidden ? this.openSave() : this.closeSave(true)));
    menu.addEventListener('keydown', (e) => {
      const items = Array.from(menu.querySelectorAll('button')) as HTMLElement[];
      const i = items.indexOf(this.doc.activeElement as HTMLElement);
      if (e.key === 'Escape') {
        // (the menu's own Esc: the pop-up stays)
        e.preventDefault();
        e.stopPropagation();
        this.closeSave(true);
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus();
      } else if (e.key === 'Home' || e.key === 'End') {
        e.preventDefault();
        items[e.key === 'Home' ? 0 : items.length - 1].focus();
      } else if (e.key === 'Tab') this.closeSave(false);
    });
    this.saveBtn = btn;
    this.saveMenu = menu;
    return el(d, 'span', { class: 'dv-save' }, [btn, menu]);
  }

  private openSave(): void {
    if (!this.saveMenu || !this.saveBtn) return;
    this.saveMenu.hidden = false;
    this.saveBtn.setAttribute('aria-expanded', 'true');
    // (listened for while it is open only)
    this.doc.addEventListener('pointerdown', this.outside, true);
    (this.saveMenu.querySelector('button') as HTMLElement).focus();
  }

  private closeSave(focusButton: boolean): void {
    this.doc.removeEventListener('pointerdown', this.outside, true);
    if (!this.saveMenu || !this.saveBtn) return;
    this.saveMenu.hidden = true;
    this.saveBtn.setAttribute('aria-expanded', 'false');
    if (focusButton) this.saveBtn.focus();
  }

  /** Save the drawing on screen (the device in the middle, in the view shown) as a picture. */
  private save(format: 'png' | 'svg'): Promise<boolean> {
    const drawn = this.pane ? (this.pane.querySelector('svg') as SVGSVGElement | null) : null;
    return drawn ? this.host.savePicture(drawn, this.device, this.mode, format) : Promise.resolve(false);
  }

  private setMode(m: DeviceViewMode): void {
    if (m === this.mode) return;
    this.mode = m;
    this.render();
    this.say(`${m === 'physical' ? 'Physical' : 'Logical'}: ${this.title()}`);
  }
}

function cssEscape(doc: Document, s: string): string {
  const w = doc.defaultView as (Window & { CSS?: { escape(s: string): string } }) | null;
  return w && w.CSS ? w.CSS.escape(s) : s.replace(/["\\]/g, '\\$&');
}
