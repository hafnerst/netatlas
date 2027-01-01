/**
 * The menu of a right-click on a device in the diagram: Connect from here, Trace path to…, Device view…, the edges its ports sit on (Physical view) or
 * its own port's side (Logical view), and Edit… (the device form's "Port placement", unfolded). It is real DOM outside
 * the diagram (never in the SVG, so no export carries it): role="menu", arrow keys move, Enter and Space act, Esc and a
 * click outside close it and the focus returns to the diagram. A toggle keeps the menu open, so two edges can be
 * unticked one after the other; each is one undo step through the same ModelDoc operation as the form.
 * Nothing here re-arms a timer; every handler acts on its event alone.
 */
import { LogicalSide, Side, SIDES } from '../model/port-sides';
import { el } from './dom';

/** What the menu needs from the application. */
export interface DeviceMenuHost {
  /** is the model edited here (the Edit workspace)? Elsewhere the menu holds only what changes nothing */
  edits(): boolean;
  /** the view on screen */
  view(): 'physical' | 'logical';
  /** the device's current edges (Physical) and own-port side ('' = automatic, Logical) */
  state(device: string): { edges: readonly Side[]; own: LogicalSide | '' } | null;
  /** one edge ticked or unticked: the refusal text when it was refused (the last edge stays), else '' */
  toggleEdge(device: string, edge: Side): string;
  /** the own port's side in the Logical view (null = automatic) */
  setOwn(device: string, side: LogicalSide | null): void;
  /** what the device's switch does now in Analyze → On / off ('' = there is none here) */
  switchText(device: string): string;
  /** flip that switch */
  flip(device: string): void;
  /** start a connection at this device (what the right-click did before the menu) */
  connect(device: string): void;
  /** the path trace from this device, the destination still to give */
  tracePath(device: string): void;
  /** open the Device view (a read-only pop-up of the device and its neighbours) */
  deviceView(device: string): void;
  /** export the device's configuration (a dialog names what blocks it or is left out) */
  exportConfig(device: string): void;
  /** open the device's Edit form with the section unfolded and focused */
  edit(device: string): void;
  /** put the focus back on the diagram */
  restoreFocus(): void;
}

const cap = (s: string): string => s[0].toUpperCase() + s.slice(1);

export class DeviceMenu {
  private menu: HTMLElement | null = null;
  private device = '';
  private readonly away = (e: Event): void => {
    if (this.menu && !this.menu.contains(e.target as Node)) this.close(false);
  };

  constructor(
    private readonly doc: Document,
    private readonly host: DeviceMenuHost,
  ) {}

  get isOpen(): boolean {
    return !!this.menu;
  }

  /** Open it for `device` at the point (x, y) of the window. */
  open(device: string, x: number, y: number): void {
    this.close(false);
    this.device = device;
    const m = el(this.doc, 'div', { class: 'doc-menu dev-menu', role: 'menu', id: 'dev-menu', 'aria-label': `${device}: actions` });
    this.menu = m;
    this.fill();
    this.doc.body.appendChild(m);
    // on screen: after the content is there its size is known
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
    return this.menu ? (Array.from(this.menu.querySelectorAll('[role^="menuitem"]')) as HTMLElement[]) : [];
  }

  /** (Re)build the items from the model's present state; `focusIndex` keeps the focus where it was. */
  private fill(focusIndex = -1, message = ''): void {
    const m = this.menu;
    if (!m) return;
    const st = this.host.state(this.device);
    m.textContent = '';
    m.appendChild(el(this.doc, 'div', { class: 'doc-menu-title' }, [this.device]));
    const item = (label: string, role: string, act: () => void, checked?: boolean): void => {
      const attrs: { [k: string]: string | null } = { type: 'button', role, class: 'doc-menu-item', tabindex: '-1' };
      if (checked !== undefined) attrs['aria-checked'] = checked ? 'true' : 'false';
      const b = el(this.doc, 'button', attrs, [checked !== undefined ? el(this.doc, 'span', { class: 'dev-menu-mark', 'aria-hidden': 'true' }, [checked ? '✓' : '']) : null, el(this.doc, 'span', { class: 'doc-menu-name' }, [label])]);
      b.addEventListener('click', act);
      m.appendChild(b);
    };
    const edits = this.host.edits();
    if (edits) item('Connect from here', 'menuitem', () => {
      const d = this.device;
      this.close(false);
      this.host.connect(d);
    });
    const flip = this.host.switchText(this.device);
    if (flip) item(flip, 'menuitem', () => {
      const d = this.device;
      this.close();
      this.host.flip(d);
    });
    item('Trace path to…', 'menuitem', () => {
      const d = this.device;
      this.close(false);
      this.host.tracePath(d);
    });
    item('Device view…', 'menuitem', () => {
      const d = this.device;
      this.close(false);
      this.host.deviceView(d);
    });
    if (st && edits) {
      m.appendChild(el(this.doc, 'div', { class: 'doc-menu-title dev-menu-head', role: 'separator' }, [this.host.view() === 'logical' ? 'Own port on' : 'Ports on']));
      if (this.host.view() === 'logical') {
        const sides: Array<[string, LogicalSide | null]> = [['Automatic', null], ['Left', 'left'], ['Right', 'right']];
        for (const [label, v] of sides) item(label, 'menuitemradio', () => this.own(v), (v || '') === st.own);
      } else {
        for (const x of SIDES) item(cap(x), 'menuitemcheckbox', () => this.edge(x), st.edges.indexOf(x) >= 0);
      }
    }
    item('Export device configuration…', 'menuitem', () => {
      const d = this.device;
      this.close(false);
      this.host.exportConfig(d);
    });
    if (edits) item('Edit…', 'menuitem', () => {
      const d = this.device;
      this.close(false);
      this.host.edit(d);
    });
    if (message) m.appendChild(el(this.doc, 'div', { class: 'dev-menu-msg', role: 'status' }, [message]));
    if (focusIndex >= 0) this.items()[Math.min(focusIndex, this.items().length - 1)].focus();
  }

  private edge(x: Side): void {
    const at = this.items().indexOf(this.doc.activeElement as HTMLElement);
    const refused = this.host.toggleEdge(this.device, x);
    this.fill(at, refused);
  }

  private own(v: LogicalSide | null): void {
    const at = this.items().indexOf(this.doc.activeElement as HTMLElement);
    this.host.setOwn(this.device, v);
    this.fill(at);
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
    // Enter and Space: a button acts on them by itself, through its click handler
  }
}
