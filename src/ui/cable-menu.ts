/**
 * The menu of a right-click on a cable (a link) in the Physical view: Insert media converter… and Edit parts…; in
 * Analyze → On / off, on a cable or an interconnect, Turn off or Turn on.
 * Real DOM outside the diagram (never in the SVG, so no export carries it), role="menu": arrow keys move, Enter and
 * Space act, Esc and a click outside close it and the focus returns to the diagram. Each choice goes through the same
 * ModelDoc operations as the form. Nothing here re-arms a timer.
 */
import { el } from './dom';

export interface CableMenuHost {
  /** the media converter dialog for the link (it asks end, fibre and one or a pair) */
  insertConverter(linkId: string): void;
  /** the link's Edit form, at its Parts section */
  editParts(linkId: string): void;
  /** what the switch of this object does now in Analyze → On / off ('' = there is none here: the model is edited) */
  switchText(ref: string): string;
  /** flip that switch */
  flip(ref: string): void;
  /** put the focus back on the diagram */
  restoreFocus(): void;
}

export class CableMenu {
  private menu: HTMLElement | null = null;
  private readonly away = (e: Event): void => {
    if (this.menu && !this.menu.contains(e.target as Node)) this.close(false);
  };

  constructor(
    private readonly doc: Document,
    private readonly host: CableMenuHost,
  ) {}

  get isOpen(): boolean {
    return !!this.menu;
  }

  /** Open it for a cable or an interconnect (`link:<id>`, `interconnect:<id>`) at the point (x, y) of the window. */
  open(ref: string, x: number, y: number): void {
    this.close(false);
    const linkId = ref.slice(ref.indexOf(':') + 1);
    const m = el(this.doc, 'div', { class: 'doc-menu dev-menu cable-menu', role: 'menu', id: 'cable-menu', 'aria-label': `${linkId}: actions` });
    m.appendChild(el(this.doc, 'div', { class: 'doc-menu-title' }, [linkId]));
    const item = (label: string, act: () => void): void => {
      const b = el(this.doc, 'button', { type: 'button', role: 'menuitem', class: 'doc-menu-item', tabindex: '-1' }, [el(this.doc, 'span', { class: 'doc-menu-name' }, [label])]);
      b.addEventListener('click', () => {
        this.close(false);
        act();
      });
      m.appendChild(b);
    };
    const flip = this.host.switchText(ref);
    if (flip) {
      item(flip, () => {
        this.host.flip(ref);
        this.host.restoreFocus();
      });
    } else {
      item('Insert media converter…', () => this.host.insertConverter(linkId));
      item('Edit parts…', () => this.host.editParts(linkId));
    }
    this.menu = m;
    this.doc.body.appendChild(m);
    const r = m.getBoundingClientRect();
    const w = this.doc.defaultView ? this.doc.defaultView.innerWidth : 1024;
    const h = this.doc.defaultView ? this.doc.defaultView.innerHeight : 768;
    m.style.left = `${Math.max(4, Math.min(x, w - r.width - 4))}px`;
    m.style.top = `${Math.max(4, Math.min(y, h - r.height - 4))}px`;
    m.addEventListener('keydown', (e) => this.key(e));
    this.doc.addEventListener('pointerdown', this.away, true);
    this.items()[0].focus();
  }

  close(restore = true): void {
    if (!this.menu) return;
    this.menu.remove();
    this.menu = null;
    this.doc.removeEventListener('pointerdown', this.away, true);
    if (restore) this.host.restoreFocus();
  }

  private items(): HTMLElement[] {
    return this.menu ? (Array.from(this.menu.querySelectorAll('[role="menuitem"]')) as HTMLElement[]) : [];
  }

  private key(e: KeyboardEvent): void {
    const list = this.items();
    const at = list.indexOf(this.doc.activeElement as HTMLElement);
    const go = (i: number): void => {
      e.preventDefault();
      list[(i + list.length) % list.length].focus();
    };
    if (e.key === 'ArrowDown') go(at + 1);
    else if (e.key === 'ArrowUp') go(at < 0 ? list.length - 1 : at - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(list.length - 1);
    else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      this.close();
    } else if (e.key === 'Tab') {
      e.preventDefault();
      this.close();
    }
  }
}
