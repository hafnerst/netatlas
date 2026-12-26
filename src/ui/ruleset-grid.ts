/**
 * The ruleset grid: a windowed ARIA grid for hundreds of rows. Only the rows in (and just around) the visible window exist as
 * DOM (about 40 of them, whatever the count: `aria-rowcount` and `aria-rowindex` tell assistive technology about the rest),
 * each cell is text, and ONE shared editor (an <input>, a <select> or a combobox) is put over the cell being edited. The grid
 * holds no data and no draft: it asks its host (ui/ruleset-editor.ts) for rows, problems and the selection and tells it what the
 * person did, so it works for any column set (model/grid-columns.ts, from the contract module).
 *
 * Keys (the focused cell owns them; the shared editor owns its own): arrows, Home/End (Ctrl: first/last cell), PageUp/PageDown
 * move; Enter or F2 edits (a printable key starts an edit with that character); Tab and Shift+Tab move to the next and previous
 * cell; one click opens a cell that has a list (Esc closes the list, a second Esc the edit); Esc in the editor cancels the edit;
 * Alt+↑/↓, Ctrl+D, Insert, Ctrl+Delete and Shift+F10 also work from the open cell; Space toggles the row's selection, Shift+Arrow extends it, Ctrl+A selects every
 * row shown; Delete deletes the selected rows (the editor asks first), with none selected it empties the cell, as Backspace
 * always does; Alt+↑ and Alt+↓ move the selected rows; Ctrl+D duplicates, Insert inserts a row, Ctrl+Delete
 * deletes the selected rows, or the active one (asks first); Shift+F10 or the menu key opens the row's menu (as a right-click does). Copy and paste
 * are the clipboard's: the host gets the text. Tab stays Excel's on purpose: F6 (the editor's) leaves the grid.
 *
 * Model text reaches the page only as text nodes. No timer: every handler acts on its event alone.
 */
import { GridColumn } from '../model/grid-columns';
import { GridRow, cellOf } from '../model/grid-draft';
import { RowProblem } from '../model/ruleset';
import { el, icon } from './dom';
import { Suggest, Suggestion } from './suggest';

export const ROW_H = 28;
const NUM_W = 56;
/** the connection mark's own narrow column at the left of the row number (the communication matrix only) */
const MARK_W = 22;
/** the header: the group band (22) over the column names (28) */
export const BAND_H = 22;
const HEAD_H = BAND_H + ROW_H;
const OVERSCAN = 6;
/**
 * the rows on each side of a whole window drawn because of a far scroll (a jump to the scroll bar's other end): the next
 * scroll step adds the rest of OVERSCAN to what is drawn, so the jump draws a sixth fewer rows (a jump is a full redraw)
 */
const JUMP_OVERSCAN = 3;
/**
 * the strip of a row's actions: a gutter of its own at the right end of every row and of the header (R2-8), always there
 * and opaque, so a cell scrolls up to it and never under a strip that appears on hover; its buttons show on one row only
 */
const ACT_W = 112;

/** The rows [first, last) a window shows: the visible ones and `over` more on each side. Pure (unit-tested). */
export function windowOf(scrollTop: number, viewH: number, rowH: number, count: number, over: number): { first: number; last: number } {
  const first = Math.max(0, Math.floor(scrollTop / rowH) - over);
  const last = Math.min(count, Math.ceil((scrollTop + viewH) / rowH) + over);
  return { first: Math.min(first, count), last: Math.max(Math.min(first, count), last) };
}

export type GridCommand = 'insert' | 'insert-above' | 'duplicate' | 'delete' | 'up' | 'down' | 'undo' | 'redo' | 'detail';

/**
 * Whether a row's traffic is modelled: `modelled` a drawn relation, `new` one this draft creates, `auto` an automatic
 * connection covers it, `none` nothing yet (a click creates the relation), `no` the row describes no single connection.
 */
export interface RowMark {
  state: 'modelled' | 'new' | 'auto' | 'none' | 'no';
  /** the relation it is, or why it is none (the tooltip) */
  text: string;
}

export interface GridHost {
  /** the row's connection mark; without this function the grid has no mark column */
  rowMark?(row: GridRow): RowMark;
  /** the mark was pressed */
  pressMark?(rowId: string): void;
  columns(): readonly GridColumn[];
  /** the number of rows in the view */
  count(): number;
  rowAt(i: number): GridRow;
  /** the row's place in the authored order (1-based) */
  position(i: number): number;
  viewIndexOf(id: string): number;
  problem(row: GridRow, col: string): RowProblem | null;
  isSelected(id: string): boolean;
  hasSelection(): boolean;
  select(ids: readonly string[], mode: 'set' | 'toggle' | 'add'): void;
  /** the reason nothing can be edited ('' when it can) */
  readOnly(): string;
  edit(id: string, col: string, text: string): void;
  command(c: GridCommand): void;
  paste(text: string, viewRow: number, col: number): void;
  copyText(): string;
  suggest(col: GridColumn, filter: string): Suggestion[];
  /**
   * The hosts and their addresses a host cell or an address cell offers while the person types, each with the cells
   * a choice sets (`cells`); null for any other cell.
   */
  hostSuggest?(row: GridRow, col: GridColumn, filter: string): Suggestion[] | null;
  /** A suggestion with `cells` was chosen: write them as one edit. */
  pick?(rowId: string, col: string, item: Suggestion): void;
  /**
   * What a cell offers as a closed list (null: it is a free-text cell): a column of the contract's lists, or the ICMP type and
   * code lists. `filter` is what the person typed ('' lists everything).
   */
  choices?(row: GridRow, col: GridColumn, filter: string): Suggestion[] | null;
  /**
   * The host list's mark of a host cell: `listed` (a small badge), or a warning with a one-click fix; null for any other cell.
   * `fix` is the button's tooltip (fixed text).
   */
  hostMark?(row: GridRow, col: GridColumn): { kind: 'listed' | 'warn' | 'plain'; fix?: string } | null;
  /** The one-click fix of a host cell's mark. */
  hostFix?(rowId: string, col: string): void;
  /** The row's right-click menu (D10): its entries for this row and cell. */
  rowMenu?(rowId: string, col: string): Array<{ label: string; run: () => void; danger?: boolean }>;
  /** A cell that cannot hold a value for this row ("greyed out": the protocol has no such option) and why ('' when it can). */
  unavailable?(row: GridRow, col: GridColumn): string;
  sort(col: string): void;
  sortState(): { col: string; dir: 'asc' | 'desc' } | null;
  announce(text: string): void;
}

interface Active {
  id: string | null;
  row: number;
  col: number;
}

export class RulesetGrid {
  readonly root: HTMLElement;
  private readonly scroller: HTMLElement;
  private readonly head: HTMLElement;
  private readonly sizer: HTMLElement;
  private readonly rowsBox: HTMLElement;
  /** the rows [first, last) in the DOM; a redraw of everything (`refresh`) sets `dirty` and draws them all again */
  private drawn: { first: number; last: number } | null = null;
  /** the scroll position and view height the drawn rows were drawn for: a second scroll event for the same place draws nothing */
  private drawnAt = '';
  private dirty = true;
  /** the row strip as built once; every row gets a deep copy (cloning is native: building four icons per row was a third of a redraw) */
  private stripTemplate: HTMLElement | null = null;
  private active: Active = { id: null, row: 0, col: 0 };
  private anchor = 0;
  /** closes the open row menu (null: none is open) */
  private menuClose: (() => void) | null = null;
  private editor: { wrap: HTMLElement; field: HTMLInputElement | HTMLSelectElement; suggest: Suggest | null; done: boolean; id: string; col: GridColumn } | null = null;

  constructor(
    private readonly doc: Document,
    private readonly host: GridHost,
    label: string,
  ) {
    this.head = el(doc, 'div', { class: 'rs-head' });
    this.rowsBox = el(doc, 'div', { class: 'rs-rows' });
    this.sizer = el(doc, 'div', { class: 'rs-sizer' }, [this.rowsBox]);
    this.scroller = el(doc, 'div', { class: 'rs-scroll' }, [this.head, this.sizer]);
    this.root = el(doc, 'div', { class: 'rs-grid', role: 'grid', 'aria-label': label, 'aria-multiselectable': 'true' }, [this.scroller]);
    this.scroller.addEventListener('scroll', () => this.renderRows(true));
    this.root.addEventListener('keydown', (e) => this.key(e));
    this.root.addEventListener('click', (e) => this.click(e));
    // the pointer coming onto a row gives its gutter the strip's buttons (they show on the hovered row only: see actionStrip)
    this.rowsBox.addEventListener('mouseover', (e) => {
      const row = (e.target as Element).closest ? ((e.target as Element).closest('.rs-row') as HTMLElement | null) : null;
      if (row) this.fillStrip(row);
    });
    // a press on the strip of a row's actions
    this.root.addEventListener('mousedown', (e) => {
      const b = (e.target as Element).closest ? ((e.target as Element).closest('.rs-act') as HTMLElement | null) : null;
      if (b) e.preventDefault(); // the strip never takes the focus from the grid
      else this.pressWhileEditing(e as MouseEvent);
    });
    this.root.addEventListener('dblclick', (e) => {
      const c = this.cellOf(e.target);
      if (c) {
        this.activate(c.row, c.col, false);
        this.startEdit();
      }
    });
    // right-click on a row (D10): Insert above / below, Duplicate, Edit row…, Delete…, and "Add to host list" on an unlisted
    // host cell; Shift+F10 or the menu key opens the same menu at the active cell (key())
    this.root.addEventListener('contextmenu', (e) => {
      const inMenu = (e.target as Element).closest ? (e.target as Element).closest('.rs-cellmenu') : null;
      if (inMenu) return e.preventDefault(); // the menu key's own event, after key() opened the row menu
      const c = this.cellOf(e.target);
      if (!c || this.editor || !this.host.rowMenu) return;
      const me = e as MouseEvent;
      e.preventDefault();
      if (me.button !== 2) return; // from the keyboard: key() has opened it at the active cell already
      this.activate(c.row, c.col < 0 ? this.active.col : c.col, false);
      this.openRowMenu(me.clientX, me.clientY);
    });
    this.root.addEventListener('paste', (e) => this.onPaste(e as ClipboardEvent));
    this.root.addEventListener('copy', (e) => this.onCopy(e as ClipboardEvent));
  }

  // ------------------------------------------------------------ geometry

  /** the row header's width: the number, with the mark's column before it where there are marks */
  private get numW(): number {
    return NUM_W + (this.host.rowMark ? MARK_W : 0);
  }

  private offsets(): number[] {
    const out: number[] = [];
    let x = this.numW;
    for (const c of this.host.columns()) {
      out.push(x);
      x += c.width;
    }
    out.push(x);
    return out;
  }

  /** The active cell's row and column as the grid shows them now. */
  get position(): { row: number; col: number; id: string | null } {
    return { ...this.active };
  }

  get isEditing(): boolean {
    return !!this.editor;
  }

  /** The cell element of the active cell, if it is in the window. */
  activeCell(): HTMLElement | null {
    return this.rowsBox.querySelector(`.rs-row[data-id="${cssId(this.active.id)}"] .rs-cell[data-c="${this.active.col}"]`) as HTMLElement | null;
  }

  // ------------------------------------------------------------ rendering

  /** Draw everything again (after the rows, the view or the columns changed), keeping the active cell where it is by id. */
  refresh(focus = false): void {
    const hadFocus = focus || this.root.contains(this.doc.activeElement);
    const n = this.host.count();
    const cols = this.host.columns();
    if (this.active.id !== null) {
      const at = this.host.viewIndexOf(this.active.id);
      if (at >= 0) this.active.row = at;
      else {
        this.active.row = Math.min(this.active.row, Math.max(0, n - 1));
        this.active.id = n ? this.host.rowAt(this.active.row).id : null;
      }
    } else if (n) this.active.id = this.host.rowAt(0).id;
    this.active.col = Math.min(this.active.col, Math.max(0, cols.length - 1));
    this.root.setAttribute('aria-rowcount', String(n + 1));
    this.root.setAttribute('aria-colcount', String(cols.length + 1));
    const off = this.offsets();
    const total = off[off.length - 1] + ACT_W;
    this.sizer.style.height = n * ROW_H + 'px';
    this.sizer.style.width = total + 'px';
    this.head.style.width = total + 'px';
    this.renderHead(cols);
    this.dirty = true;
    this.renderRows();
    if (hadFocus && n) this.focusCell();
  }

  private renderHead(cols: readonly GridColumn[]): void {
    const d = this.doc;
    while (this.head.firstChild) this.head.removeChild(this.head.firstChild);
    const sort = this.host.sortState();
    // the band: one coloured segment per column group, over its columns (DECISIONS-RS-UX D6); the text is fixed, never model text
    const band = el(d, 'div', { class: 'rs-band', 'aria-hidden': 'true' });
    const lead = el(d, 'div', { class: 'rs-bseg rs-blead' });
    lead.style.width = this.numW + (cols[0] && cols[0].kind === 'id' ? cols[0].width : 0) + 'px';
    band.appendChild(lead);
    let seg: HTMLElement | null = null;
    let segId = '';
    for (const c of cols) {
      if (c.kind === 'id') continue;
      const gid = c.group ? c.group.id : '';
      if (!seg || gid !== segId) {
        seg = el(d, 'div', { class: 'rs-bseg' + (c.group ? ' rs-g' + c.group.tone : ''), 'data-g': gid }, [c.group ? c.group.label : '']);
        seg.style.width = '0px';
        band.appendChild(seg);
        segId = gid;
      }
      seg.style.width = parseFloat(seg.style.width) + c.width + 'px';
    }
    const names = el(d, 'div', { class: 'rs-names', role: 'row', 'aria-rowindex': '1' });
    this.head.appendChild(band);
    this.head.appendChild(names);
    names.appendChild(el(d, 'div', { class: 'rs-hcell rs-num', role: 'columnheader', 'aria-colindex': '1', title: 'The row’s place in the authored order. Click a row’s number to select it' }, ['#']));
    cols.forEach((c, k) => {
      const sorted = sort && sort.col === c.id ? sort.dir : null;
      const h = el(d, 'div', { class: 'rs-hcell' + (k === 0 && c.kind === 'id' ? ' rs-frozen' : '') + (c.group ? ' rs-g' + c.group.tone : '') + (c.group && c.group.first ? ' rs-gfirst' : '') + (c.optional ? ' rs-hopt' : ''), role: 'columnheader', 'aria-colindex': String(k + 2), 'aria-sort': sorted ? (sorted === 'asc' ? 'ascending' : 'descending') : 'none', title: `${c.legend.meaning}\n${c.legend.values}${c.optional ? '\n(optional: it may stay empty)' : ''}`, 'data-h': c.id }, [
        el(d, 'button', { type: 'button', class: 'rs-hbtn', tabindex: '-1', 'aria-label': `${c.id}: sort the view (the order of the rows does not change)` }, [c.id, sorted ? (sorted === 'asc' ? ' ▲' : ' ▼') : '']),
      ]);
      h.style.width = c.width + 'px';
      if (k === 0 && c.kind === 'id') h.style.left = this.numW + 'px';
      names.appendChild(h);
    });
    const numCell = names.firstChild as unknown as HTMLElement;
    numCell.style.width = this.numW + 'px';
    // the gutter's head (the row strip's column): empty, opaque, at the right edge like the strips below it
    if (!this.host.readOnly()) {
      names.appendChild(el(d, 'div', { class: 'rs-hcell rs-hgut', 'aria-hidden': 'true' }));
      band.appendChild(el(d, 'div', { class: 'rs-bseg rs-bgut', 'aria-hidden': 'true' }));
    }
  }

  /** The row menu at a point of the window (or at the active cell): the host's entries for the active row and column. */
  private openRowMenu(x: number, y: number): void {
    if (!this.host.rowMenu || !this.active.id) return;
    const col = this.host.columns()[this.active.col];
    const items = this.host.rowMenu(this.active.id, col ? col.id : '');
    if (!items.length) return;
    this.openCellMenu({ clientX: x, clientY: y } as MouseEvent, items);
  }

  /** A small menu at the pointer (one level: the cell menu). Esc, a click elsewhere or a choice closes it. */
  private openCellMenu(e: MouseEvent, items: Array<{ label: string; run: () => void; danger?: boolean }>): void {
    const d = this.doc;
    const old = this.root.querySelector('.rs-cellmenu');
    if (old && old.parentNode) old.parentNode.removeChild(old);
    const menu = el(d, 'div', { class: 'rs-cellmenu', role: 'menu', 'aria-label': 'Row' }, items.map((it) => el(d, 'button', { type: 'button', role: 'menuitem', tabindex: '-1', class: 'mini' + (it.danger ? ' danger' : '') }, [it.label])));
    const box = this.root.getBoundingClientRect();
    menu.style.left = Math.max(0, e.clientX - box.left) + 'px';
    menu.style.top = Math.max(0, e.clientY - box.top) + 'px';
    const close = (): void => {
      if (menu.parentNode) menu.parentNode.removeChild(menu);
      d.removeEventListener('mousedown', away, true);
      if (this.menuClose === close) this.menuClose = null;
    };
    if (this.menuClose) this.menuClose();
    this.menuClose = close;
    const away = (ev: Event): void => {
      if (!menu.contains(ev.target as Node)) close();
    };
    Array.from(menu.querySelectorAll('button')).forEach((b, k) =>
      b.addEventListener('click', () => {
        close();
        items[k].run();
      }),
    );
    menu.addEventListener('keydown', (ev) => {
      const bs = Array.from(menu.querySelectorAll('button')) as HTMLElement[];
      const at = bs.indexOf(d.activeElement as HTMLElement);
      if (ev.key === 'Escape' || ev.key === 'Tab') {
        ev.preventDefault();
        ev.stopPropagation();
        close();
        this.focusCell();
      } else if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
        ev.preventDefault();
        bs[(at + (ev.key === 'ArrowDown' ? 1 : bs.length - 1)) % bs.length].focus();
      } else if (ev.key === 'Home' || ev.key === 'End') {
        ev.preventDefault();
        bs[ev.key === 'Home' ? 0 : bs.length - 1].focus();
      }
    });
    d.addEventListener('mousedown', away, true);
    this.root.appendChild(menu);
    // inside the grid (its edge clips): move the menu back when it would stick out at the right or the bottom
    const mw = menu.offsetWidth;
    const mh = menu.offsetHeight;
    if (box.width && mw) menu.style.left = Math.max(0, Math.min(parseFloat(menu.style.left), box.width - mw - 4)) + 'px';
    if (box.height && mh) menu.style.top = Math.max(0, Math.min(parseFloat(menu.style.top), box.height - mh - 4)) + 'px';
    const first = menu.querySelector('button');
    if (first) (first as HTMLElement).focus();
  }

  /** Close the row menu if it is open (Esc on the editor); whether one was open. */
  closeMenu(): boolean {
    const close = this.menuClose;
    if (!close) return false;
    close();
    this.focusCell();
    return true;
  }

  /** One row of the window as it is drawn now. */
  private buildRow(i: number, cols: readonly GridColumn[], ro: string): HTMLElement {
    const d = this.doc;
    const r = this.host.rowAt(i);
    const sel = this.host.isSelected(r.id);
    const row = el(d, 'div', { class: 'rs-row' + (sel ? ' rs-sel' : ''), role: 'row', 'aria-rowindex': String(i + 2), 'aria-selected': sel ? 'true' : 'false', 'data-id': r.id });
    row.style.height = ROW_H + 'px';
    if (i === this.active.row) row.classList.add('rs-cur');
    const num = el(d, 'div', { class: 'rs-cell rs-num', role: 'rowheader', 'aria-colindex': '1', title: sel ? 'Selected: click to change the selection' : 'Click to select the row' }, [String(this.host.position(i))]);
    if (this.host.rowMark) this.addMark(num, this.host.rowMark(r));
    num.style.width = this.numW + 'px';
    row.appendChild(num);
    cols.forEach((c, k) => {
      const text = cellOf(r, c.id);
      const p = this.host.problem(r, c.id);
      const isActive = i === this.active.row && k === this.active.col;
      const na = c.kind !== 'id' && this.host.unavailable ? this.host.unavailable(r, c) : '';
      // (a closed-list cell: an enum is always one; only the ICMP columns depend on the row)
      const list = !na && c.kind !== 'id' && !ro && (c.kind === 'enum' || (c.kind === 'icmp' && this.listOf(r, c) !== null));
      const optional = c.empty === 'allowed' && c.kind !== 'id';
      const cls = 'rs-cell' + (c.mono ? ' mono' : '') + (k === 0 && c.kind === 'id' ? ' rs-frozen' : '') + (p ? (p.severity === 'error' ? ' rs-bad' : ' rs-warn') : '') + (c.kind === 'id' || ro ? ' rs-ro' : '') + (c.group && c.group.first ? ' rs-gfirst' : '') + (na ? ' rs-na' : '') + (list ? ' rs-list' : '') + (optional ? ' rs-opt' : '') + (isActive ? ' rs-active' : '');
      const cell = el(d, 'div', { class: cls, role: 'gridcell', 'data-c': String(k), tabindex: isActive ? '0' : '-1' }, [text]);
      if (na) {
        cell.setAttribute('aria-disabled', 'true');
        cell.setAttribute('title', na);
      } else if (!text && c.kind !== 'id') {
        // an empty cell says what it wants: a closed list "Choose…", an optional field "optional", a required one nothing (its tint)
        cell.appendChild(el(d, 'span', { class: 'rs-ph', 'aria-hidden': 'true' }, [list ? 'Choose…' : optional ? 'optional' : '']));
      }
      if (c.kind === 'icmp' && text && !na) {
        // DECISIONS-RS-UX D5: a filled ICMP cell names its value, "8 (Echo request)", from the list the cell offers
        const v = text.trim();
        const hit = (this.listOf(r, c) || []).find((x) => x.value === v && !!x.detail && x.value !== 'ANY');
        if (hit) {
          cell.appendChild(el(d, 'span', { class: 'rs-cellname' }, [` (${hit.detail})`]));
          if (!p) cell.setAttribute('title', `${v}: ${hit.detail}`);
        }
      }
      if (list) cell.appendChild(el(d, 'span', { class: 'rs-caret', 'aria-hidden': 'true' }, ['▾']));
      const hm = this.host.hostMark && (c.id === 's-host' || c.id === 'd-host') ? this.host.hostMark(r, c) : null;
      if (hm && hm.kind === 'listed') cell.appendChild(el(d, 'span', { class: 'rs-listed', title: 'This host is in the host list', 'aria-label': 'listed' }, ['listed']));
      if (hm && hm.fix) cell.appendChild(el(d, 'button', { type: 'button', class: 'rs-fix', 'data-fix': c.id, tabindex: '-1', title: hm.fix }, ['Fix']));
      if (p) {
        cell.setAttribute('title', p.message);
        if (p.severity === 'error') cell.setAttribute('aria-invalid', 'true');
        cell.appendChild(el(d, 'span', { class: 'rs-mark', 'aria-hidden': 'true' }, [p.severity === 'error' ? '✖' : '⚠']));
        cell.appendChild(el(d, 'span', { class: 'sr-only' }, [(p.severity === 'error' ? ' Error: ' : ' Warning: ') + p.message]));
      }
      cell.style.width = c.width + 'px';
      if (k === 0 && c.kind === 'id') cell.style.left = this.numW + 'px';
      row.appendChild(cell);
    });
    if (!ro) {
      row.appendChild(el(d, 'div', { class: 'rs-acts' }));
      if (i === this.active.row) this.fillStrip(row);
    }
    return row;
  }

  /** The row's connection mark at the left of its number: its shape says the state (filled, dashed, hollow, none), its name and tooltip which. */
  private addMark(num: HTMLElement, m: RowMark): void {
    num.classList.add('rs-marked');
    if (m.state === 'no') {
      num.insertBefore(el(this.doc, 'span', { class: 'rs-mk-no', title: m.text }), num.firstChild);
      return;
    }
    num.insertBefore(el(this.doc, 'button', { type: 'button', class: 'rs-mk rs-mk-' + m.state, tabindex: '-1', title: m.text, 'aria-label': m.text }), num.firstChild);
  }

  /** Draw the rows of the window. A redraw caused by the person's scrolling (`scrolled`) never scrolls back to the active cell. */
  private renderRows(scrolled = false): void {
    const n = this.host.count();
    const cols = this.host.columns();
    const off = this.offsets();
    const viewH = Math.max(ROW_H * 3, (this.scroller.clientHeight || 420) - HEAD_H);
    const at = this.scroller.scrollTop + '/' + viewH + '/' + n;
    if (scrolled && !this.dirty && this.drawn !== null && at === this.drawnAt) return;
    this.drawnAt = at;
    let { first, last } = windowOf(this.scroller.scrollTop, viewH, ROW_H, n, OVERSCAN);
    if (scrolled && (this.dirty || this.drawn === null || last <= this.drawn.first || first >= this.drawn.last)) ({ first, last } = windowOf(this.scroller.scrollTop, viewH, ROW_H, n, JUMP_OVERSCAN));
    this.rowsBox.style.top = first * ROW_H + 'px';
    // (the row menu lives in the grid too: a redraw never takes the focus back from it)
    const inMenu = !!(this.doc.activeElement && (this.doc.activeElement as Element).closest && (this.doc.activeElement as Element).closest('.rs-cellmenu'));
    const hadFocus = this.root.contains(this.doc.activeElement) && !this.editor && !inMenu;
    const ro = this.host.readOnly();
    const incremental = scrolled && !this.dirty && this.drawn !== null && last > this.drawn.first && first < this.drawn.last;
    if (incremental && this.drawn) {
      // a scroll keeps the rows still in the window and draws only the ones that came in (the editor lives in the sizer beside
      // the rows: it survives a scroll and is removed only when it ends)
      while (this.drawn.first < first && this.rowsBox.firstChild) {
        this.rowsBox.removeChild(this.rowsBox.firstChild);
        this.drawn.first++;
      }
      while (this.drawn.last > last && this.rowsBox.lastChild) {
        this.rowsBox.removeChild(this.rowsBox.lastChild);
        this.drawn.last--;
      }
      for (let i = this.drawn.first - 1; i >= first; i--) this.rowsBox.insertBefore(this.buildRow(i, cols, ro), this.rowsBox.firstChild);
      for (let i = this.drawn.last; i < last; i++) this.rowsBox.appendChild(this.buildRow(i, cols, ro));
    } else {
      // one removal and one insertion: a child at a time cost a jump a fifth of its time
      this.rowsBox.textContent = '';
      const rows = this.doc.createDocumentFragment();
      for (let i = first; i < last; i++) rows.appendChild(this.buildRow(i, cols, ro));
      this.rowsBox.appendChild(rows);
      this.dirty = false;
    }
    this.drawn = { first, last };
    // an empty view keeps one tab stop: the grid itself
    if (!n) this.root.setAttribute('tabindex', '0');
    else this.root.removeAttribute('tabindex');
    // a scroll or a redraw gives the focus back to the active cell where it is drawn, and never scrolls to it: a person who
    // scrolls away from the active cell (the wheel, a scroll bar) stays where they scrolled
    if (hadFocus) {
      if (!scrolled) this.focusCell();
      else {
        const c = this.activeCell();
        if (c) c.focus({ preventScroll: true });
      }
    }
    void off;
  }

  /** Put the focus on the active cell, scrolling it into view first. */
  focusCell(): void {
    this.ensureVisible();
    const c = this.activeCell();
    if (c) c.focus({ preventScroll: true });
  }

  /** Scroll so that the active cell is shown (the rows are re-drawn by the scroll event, or here when nothing scrolled). */
  ensureVisible(): void {
    const sc = this.scroller;
    const viewH = (sc.clientHeight || 420) - HEAD_H;
    const top = this.active.row * ROW_H;
    let moved = false;
    if (top < sc.scrollTop) {
      sc.scrollTop = top;
      moved = true;
    } else if (top + ROW_H > sc.scrollTop + viewH) {
      sc.scrollTop = top + ROW_H - viewH;
      moved = true;
    }
    const off = this.offsets();
    const cols = this.host.columns();
    const frozen = this.numW + (cols[0] && cols[0].kind === 'id' ? cols[0].width : 0);
    const left = off[this.active.col];
    const right = off[this.active.col + 1];
    const viewW = sc.clientWidth - (this.host.readOnly() ? 0 : ACT_W);
    if (this.active.col > 0 || !(cols[0] && cols[0].kind === 'id')) {
      if (left < sc.scrollLeft + frozen) sc.scrollLeft = Math.max(0, left - frozen);
      else if (right > sc.scrollLeft + viewW) sc.scrollLeft = right - viewW;
    }
    if (moved) this.renderRows();
  }

  // ------------------------------------------------------------ navigation

  private cellOf(t: EventTarget | null): { row: number; col: number } | null {
    const node = t as Element | null;
    const cell = node && node.closest ? (node.closest('.rs-cell') as HTMLElement | null) : null;
    const row = cell ? (cell.closest('.rs-row') as HTMLElement | null) : null;
    if (!cell || !row) return null;
    const at = this.host.viewIndexOf(row.getAttribute('data-id') || '');
    if (at < 0) return null;
    return { row: at, col: cell.classList.contains('rs-num') ? -1 : Number(cell.getAttribute('data-c')) };
  }

  /** Make (row, col) the active cell. */
  activate(row: number, col: number, focus = true): void {
    const n = this.host.count();
    const cols = this.host.columns();
    if (!n || !cols.length) return;
    this.active.row = Math.max(0, Math.min(n - 1, row));
    this.active.col = Math.max(0, Math.min(cols.length - 1, col));
    this.active.id = this.host.rowAt(this.active.row).id;
    // Moving the active cell never rebuilds the rows that are drawn: only the tab stop and the mark move, so the cell a click
    // hit is still there for the second click (the browser's dblclick) and nothing flickers on a large table.
    const prev = this.rowsBox.querySelector('.rs-cell[tabindex="0"]') as HTMLElement | null;
    const next = this.activeCell();
    if (next) {
      if (prev && prev !== next) {
        prev.setAttribute('tabindex', '-1');
        prev.classList.remove('rs-active');
      }
      next.setAttribute('tabindex', '0');
      next.classList.add('rs-active');
      this.rowsBox.querySelectorAll('.rs-row.rs-cur').forEach((r) => r.classList.remove('rs-cur'));
      const rowEl = next.parentElement;
      if (rowEl) {
        rowEl.classList.add('rs-cur');
        this.fillStrip(rowEl);
      }
    } else this.renderRows(); // outside the drawn window: draw, then scroll to it (focusCell / ensureVisible draw again)
    if (focus) this.focusCell();
    else this.ensureVisible();
  }

  /**
   * The strip a row shows while the pointer or the focus is on it: Insert above, Insert below, Duplicate, Delete. Every row
   * has the strip's gutter; only the current row and a row the pointer came onto get its buttons (copies of one built strip),
   * because hidden buttons in every row cost a redraw a third of its time in style and paint. A hidden button took no click
   * before either, so nothing a person can reach changes.
   */
  private fillStrip(row: HTMLElement): void {
    const gutter = row.lastElementChild as HTMLElement | null;
    if (!gutter || !gutter.classList.contains('rs-acts') || gutter.firstChild) return;
    if (!this.stripTemplate) this.stripTemplate = this.actionStrip(this.doc);
    const strip = this.stripTemplate.cloneNode(true) as HTMLElement;
    gutter.setAttribute('role', 'group');
    gutter.setAttribute('aria-label', 'Row actions');
    while (strip.firstChild) gutter.appendChild(strip.firstChild);
  }

  private actionStrip(d: Document): HTMLElement {
    const mk = (a: string, label: string, glyph: string): HTMLElement => el(d, 'button', { type: 'button', class: 'rs-act' + (a === 'delete' ? ' danger' : ''), 'data-a': a, tabindex: '-1', title: label, 'aria-label': label }, [icon(d, glyph)]);
    return el(d, 'div', { class: 'rs-acts', role: 'group', 'aria-label': 'Row actions' }, [mk('insert-above', 'Insert a row above', 'insert-above'), mk('insert', 'Insert a row below', 'insert-below'), mk('duplicate', 'Duplicate the row (Ctrl+D)', 'duplicate'), mk('delete', 'Delete the row (Ctrl+Delete)', 'delete')]);
  }

  private click(e: MouseEvent): void {
    const fix = (e.target as Element).closest ? ((e.target as Element).closest('.rs-fix') as HTMLElement | null) : null;
    if (fix) {
      const frow = fix.closest('.rs-row') as HTMLElement | null;
      if (frow && this.host.hostFix) this.host.hostFix(frow.getAttribute('data-id') || '', fix.getAttribute('data-fix') || '');
      return;
    }
    const mk = (e.target as Element).closest ? (e.target as Element).closest('.rs-mk') : null;
    if (mk) {
      const mrow = mk.closest('.rs-row') as HTMLElement | null;
      const id = mrow ? mrow.getAttribute('data-id') || '' : '';
      const at = this.host.viewIndexOf(id);
      if (at >= 0) this.activate(at, this.active.col);
      if (at >= 0 && this.host.pressMark) this.host.pressMark(id);
      return;
    }
    const act = (e.target as Element).closest ? ((e.target as Element).closest('.rs-act') as HTMLElement | null) : null;
    if (act) {
      const row = act.closest('.rs-row') as HTMLElement | null;
      const at = row ? this.host.viewIndexOf(row.getAttribute('data-id') || '') : -1;
      if (at < 0) return;
      this.activate(at, this.active.col);
      // the row the strip belongs to is the one acted on, even when others were selected
      // (Delete on a selected row means the whole selection: the question it asks names the rows)
      if (!(act.getAttribute('data-a') === 'delete' && this.host.isSelected(this.host.rowAt(at).id))) this.host.select([this.host.rowAt(at).id], 'set');
      this.host.command((act.getAttribute('data-a') || 'insert') as GridCommand);
      return;
    }
    const head = (e.target as Element).closest ? ((e.target as Element).closest('.rs-hcell[data-h]') as HTMLElement | null) : null;
    if (head) {
      this.host.sort(head.getAttribute('data-h') || '');
      return;
    }
    const c = this.cellOf(e.target);
    if (c) this.pressCell(c, e);
  }

  /** A press on a row's number (col -1: it selects) or on a cell (it becomes the active one, and may open). */
  private pressCell(c: { row: number; col: number }, e: MouseEvent): void {
    if (c.col < 0) {
      this.activate(c.row, this.active.col);
      const id = this.host.rowAt(c.row).id;
      if (e.shiftKey) this.selectRange(this.anchor, c.row);
      else if (e.ctrlKey || e.metaKey) this.host.select([id], 'toggle');
      else this.host.select([id], 'set');
      if (!e.shiftKey) this.anchor = c.row; // (a second Shift+click still ranges from the same row)
      return;
    }
    this.activate(c.row, c.col);
    // A closed list, and a cell with suggestions (hosts, addresses, interfaces, zones, filter groups), opens at once with its
    // whole list. Any other cell starts its edit from a second press, by `click`'s detail: the first click does not replace
    // the cells, so the browser's own dblclick works too, but a script or an older browser may send only the clicks.
    const row = this.host.rowAt(c.row);
    const col = this.host.columns()[c.col];
    if (col && col.kind !== 'id' && (e.detail >= 2 || this.listOf(row, col) !== null || (this.suggestionKind(row, col) !== null && !this.host.readOnly()))) this.startEdit();
  }

  /**
   * A press on a cell or a row number while an edit has changed its cell: writing it redraws the rows before the click
   * could arrive, so the edit is written and the press acted on here.
   */
  private pressWhileEditing(e: MouseEvent): void {
    const ed = this.editor;
    if (!ed || ed.done || e.button !== 0) return;
    const c = this.cellOf(e.target);
    if (!c || (e.target as Element).closest('.rs-fix, .rs-mk')) return;
    const now = this.textOf(ed.id, ed.col.id);
    if (now === null || ed.field.value.trim() === now) return; // no redraw: the click arrives by itself
    const id = this.host.rowAt(c.row).id;
    e.preventDefault();
    this.commit(false);
    const at = this.host.viewIndexOf(id);
    if (at >= 0) this.pressCell({ row: at, col: c.col }, e);
  }

  /** What a free-text cell suggests: hosts with their addresses, names alone, or nothing. */
  private suggestionKind(row: GridRow, col: GridColumn): 'hosts' | 'names' | null {
    if (this.host.hostSuggest && this.host.hostSuggest(row, col, '') !== null) return 'hosts';
    return col.kind === 'host' || picksName(col) ? 'names' : null;
  }

  /** The closed list a cell offers now (null: free text, or the cell takes no value). */
  private listOf(row: GridRow, col: GridColumn): Suggestion[] | null {
    if (this.host.unavailable && this.host.unavailable(row, col)) return null;
    if (this.host.choices) {
      const r = this.host.choices(row, col, '');
      if (r) return r;
    }
    if (col.kind === 'enum' && col.values) return col.values.map((v) => ({ value: v }));
    return null;
  }

  private selectRange(a: number, b: number): void {
    const ids: string[] = [];
    const last = Math.min(Math.max(a, b), this.host.count() - 1); // (the anchor may lie past rows that were deleted since)
    for (let i = Math.min(a, b, last); i <= last; i++) ids.push(this.host.rowAt(i).id);
    this.host.select(ids, 'set');
  }

  private key(e: KeyboardEvent): void {
    const t = e.target as HTMLElement;
    if (this.editor && this.editor.wrap.contains(t)) return;
    if (!t.classList || !t.classList.contains('rs-cell')) {
      return;
    }
    const n = this.host.count();
    const cols = this.host.columns();
    const { row, col } = this.active;
    const go = (r: number, c: number, extend = false): void => {
      e.preventDefault();
      this.activate(r, c);
      if (extend) this.selectRange(this.anchor, Math.max(0, Math.min(n - 1, r)));
      else this.anchor = this.active.row;
    };
    const page = Math.max(1, Math.floor(((this.scroller.clientHeight || 420) - HEAD_H) / ROW_H) - 1);
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      this.host.command(e.key === 'ArrowUp' ? 'up' : 'down');
      return;
    }
    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      const k = e.key.toLowerCase();
      if (k === 'a') {
        e.preventDefault();
        this.selectRange(0, n - 1);
        return;
      }
      if (k === 'd') {
        e.preventDefault();
        this.host.command('duplicate');
        return;
      }
      if (e.key === 'Delete') {
        e.preventDefault();
        this.host.command('delete');
        return;
      }
      if (e.key === 'Home') return go(0, 0);
      if (e.key === 'End') return go(n - 1, cols.length - 1);
      if (k === 'z' || k === 'y') {
        e.preventDefault();
        e.stopPropagation();
        this.host.command(k === 'y' || e.shiftKey ? 'redo' : 'undo');
        return;
      }
      return;
    }
    if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
      e.preventDefault();
      const c = this.activeCell();
      const r = c ? c.getBoundingClientRect() : this.root.getBoundingClientRect();
      this.openRowMenu(r.left + 8, r.bottom - 4);
      return;
    }
    switch (e.key) {
      case 'ArrowDown':
        return go(row + 1, col, e.shiftKey);
      case 'ArrowUp':
        return go(row - 1, col, e.shiftKey);
      case 'ArrowRight':
        return go(row, col + 1);
      case 'ArrowLeft':
        return go(row, col - 1);
      case 'Home':
        return go(row, 0);
      case 'End':
        return go(row, cols.length - 1);
      case 'PageDown':
        return go(row + page, col);
      case 'PageUp':
        return go(row - page, col);
      case 'Tab':
        if (e.shiftKey ? col > 0 || row > 0 : col < cols.length - 1 || row < n - 1) {
          if (e.shiftKey) return go(col > 0 ? row : row - 1, col > 0 ? col - 1 : cols.length - 1);
          return go(col < cols.length - 1 ? row : row + 1, col < cols.length - 1 ? col + 1 : 0);
        }
        return; // the first or last cell: Tab leaves the grid
      case 'Enter':
      case 'F2':
        e.preventDefault();
        this.startEdit();
        return;
      case ' ':
        e.preventDefault();
        if (n) this.host.select([this.host.rowAt(row).id], 'toggle');
        return;
      case 'Delete':
      case 'Backspace': {
        e.preventDefault();
        if (e.key === 'Delete' && this.host.hasSelection()) return this.host.command('delete');
        if (n && cols[col] && cols[col].kind !== 'id' && !this.host.readOnly()) this.host.edit(this.host.rowAt(row).id, cols[col].id, '');
        else if (this.host.readOnly()) this.host.announce(this.host.readOnly());
        return;
      }
      case 'Insert':
        e.preventDefault();
        this.host.command('insert');
        return;
      default:
        if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
          e.preventDefault();
          this.startEdit(e.key);
        }
    }
  }

  // ------------------------------------------------------------ editing

  /** Edit the active cell (with `initial` typed in, replacing the text, or the cell's text). */
  startEdit(initial?: string): void {
    const cols = this.host.columns();
    const col = cols[this.active.col];
    if (!col || this.active.id === null) return;
    const ro = this.host.readOnly();
    if (ro) return this.host.announce(ro);
    if (col.kind === 'id') return this.host.announce('The id of a row cannot be edited');
    this.endEdit(false);
    const row = this.host.rowAt(this.active.row);
    const d = this.doc;
    const off = this.offsets();
    const wrap = el(d, 'div', { class: 'rs-editor' });
    wrap.style.left = off[this.active.col] + 'px';
    wrap.style.top = this.active.row * ROW_H + 'px';
    wrap.style.width = col.width + 'px';
    wrap.style.height = ROW_H + 'px';
    let field: HTMLInputElement | HTMLSelectElement;
    let suggest: Suggest | null = null;
    const current = cellOf(row, col.id);
    const list = this.listOf(row, col);
    if (list) {
      // A closed list is a combobox: ONE click opens it with every value and what it means, typing filters, Enter picks. What is
      // typed and not picked still goes through the cell's grammar (a value that is not on the list is marked, never dropped).
      const inp = el(d, 'input', { type: 'text', class: 'rs-field rs-listfield' + (col.mono ? ' mono' : ''), 'aria-label': `${col.id} of ${row.id}`, autocomplete: 'off', spellcheck: 'false' }) as HTMLInputElement;
      inp.value = initial !== undefined ? initial : current;
      let typed = initial !== undefined;
      inp.addEventListener('input', () => {
        typed = true;
      });
      field = inp;
      suggest = new Suggest(inp, wrap, (f) => {
        const all = this.listOf(row, col) || [];
        const q = typed ? f.trim().toLowerCase() : '';
        return q ? all.filter((s) => s.value.toLowerCase().indexOf(q) >= 0 || (s.detail || '').toLowerCase().indexOf(q) >= 0) : all;
      }, `Values for ${col.id}`, () => this.commit(true));
      const sug = suggest;
      inp.addEventListener('input', () => sug.activateFirst()); // after the list's own input handler has redrawn it
    } else {
      const inp = el(d, 'input', { type: 'text', class: 'rs-field' + (col.mono ? ' mono' : ''), 'aria-label': `${col.id} of ${row.id}`, autocomplete: 'off', spellcheck: 'false' }) as HTMLInputElement;
      inp.value = initial !== undefined ? initial : current;
      field = inp;
      // the list is there as soon as the cell is edited: the whole list until something is typed (the cell's text is no filter)
      let typed = initial !== undefined;
      inp.addEventListener('input', () => {
        typed = true;
      });
      const filter = (f: string): string => (typed ? f : '');
      const kind = this.suggestionKind(row, col);
      if (kind === 'hosts') {
        // a host with its address: a pick fills this cell and the one beside it. Nothing is active until an arrow key says so,
        // so Enter and Tab still take what was typed
        suggest = new Suggest(inp, wrap, (f) => this.host.hostSuggest!(row, col, filter(f)) || [], `Hosts and addresses for ${col.id}`, (_v, it) => this.commit(true, 0, 0, it));
      } else if (kind === 'names') {
        suggest = new Suggest(inp, wrap, (f) => this.host.suggest(col, filter(f)), `Suggestions for ${col.id}`, () => this.commit(true));
      }
    }
    wrap.appendChild(field);
    this.sizer.appendChild(wrap);
    this.editor = { wrap, field, suggest, done: false, id: row.id, col };
    field.addEventListener('keydown', (e) => this.editorKey(e as KeyboardEvent));
    // the second press of a double-click lands in the field that the first one opened: the whole text stays selected, so
    // what is typed replaces it (a later double-click selects a word, as in any field)
    field.addEventListener('mousedown', (e) => {
      if ((e as MouseEvent).detail >= 2) e.preventDefault();
    }, { once: true });
    field.addEventListener('blur', () => {
      // a press on the suggestion list does not blur (see Suggest); anything else ends the edit with what was typed
      if (this.editor && this.editor.field === field && !this.editor.done) this.commit(false);
    });
    field.addEventListener('paste', (e) => {
      const text = (e as ClipboardEvent).clipboardData ? (e as ClipboardEvent).clipboardData!.getData('text/plain') : '';
      if (/[\t\r\n]/.test(text)) {
        e.preventDefault();
        this.endEdit(true);
        this.host.paste(text, this.active.row, this.active.col);
      }
    });
    field.focus();
    if (field instanceof HTMLInputElement) {
      if (initial === undefined) field.select();
      else field.setSelectionRange(field.value.length, field.value.length);
      if (suggest) {
        suggest.show();
        // (a host or address list has nothing active: Enter and Tab keep what the cell holds, a pick writes the cell beside it too)
        if ((list || picksName(col)) && initial === undefined) suggest.activate(current);
      }
    }
  }

  private editorKey(e: KeyboardEvent): void {
    const ed = this.editor;
    if (!ed) return;
    if (this.rowKey(e)) return;
    if (ed.suggest && ed.suggest.key(e)) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      this.endEdit(true);
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      this.commit(true, 1, 0);
    } else if (e.key === 'Tab') {
      e.preventDefault();
      e.stopPropagation();
      this.commit(true, 0, e.shiftKey ? -1 : 1);
    }
  }

  /**
   * The row's keys from an open cell (one click opens most cells, so they must not need a closed one): the edit ends with
   * what was typed, then the key acts on that row. Ctrl+Delete deletes a word once the text was changed.
   */
  private rowKey(e: KeyboardEvent): boolean {
    const ed = this.editor!;
    const ctrl = e.ctrlKey || e.metaKey;
    const plain = !ctrl && !e.altKey && !e.shiftKey;
    let command: GridCommand | 'menu';
    if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) command = 'menu';
    else if (e.altKey && !ctrl && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) command = e.key === 'ArrowUp' ? 'up' : 'down';
    else if (ctrl && !e.altKey && e.key.toLowerCase() === 'd') command = 'duplicate';
    else if (ctrl && e.key === 'Delete' && ed.field.value === this.textOf(ed.id, ed.col.id)) command = 'delete';
    else if (plain && e.key === 'Insert') command = 'insert';
    else return false;
    e.preventDefault();
    e.stopPropagation();
    const col = this.active.col;
    this.commit(false);
    const at = this.host.viewIndexOf(ed.id);
    if (at < 0) return true; // the edit took the row out of the view (a search or a filter)
    this.activate(at, col);
    if (command !== 'menu') this.host.command(command);
    else {
      const c = this.activeCell();
      const r = c ? c.getBoundingClientRect() : this.root.getBoundingClientRect();
      this.openRowMenu(r.left + 8, r.bottom - 4);
    }
    return true;
  }

  private textOf(id: string, col: string): string | null {
    const at = this.host.viewIndexOf(id);
    return at < 0 ? null : cellOf(this.host.rowAt(at), col);
  }

  /** End the edit with what was typed; `then` moves the active cell by (rows, columns) afterwards. */
  private commit(refocus: boolean, dRow = 0, dCol = 0, item?: Suggestion): void {
    const ed = this.editor;
    if (!ed || ed.done) return;
    ed.done = true;
    const text = ed.field.value;
    const row = this.host.viewIndexOf(ed.id) >= 0 ? this.host.rowAt(this.host.viewIndexOf(ed.id)) : null;
    this.removeEditor();
    if (row && item && item.cells && this.host.pick) this.host.pick(ed.id, ed.col.id, item);
    else if (row && text.trim() !== cellOf(row, ed.col.id)) this.host.edit(ed.id, ed.col.id, text);
    // left for another place: a change has redrawn the rows already (the host's update), and without one a redraw here would
    // take away the cell that is being clicked before its click arrives
    if (!refocus) return;
    const n = this.host.count();
    const cols = this.host.columns();
    let r = this.active.row + dRow;
    let c = this.active.col + dCol;
    if (c >= cols.length) {
      c = 0;
      r++;
    }
    if (c < 0) {
      c = cols.length - 1;
      r--;
    }
    this.active.row = Math.max(0, Math.min(n - 1, r));
    this.active.col = Math.max(0, Math.min(cols.length - 1, c));
    this.active.id = n ? this.host.rowAt(this.active.row).id : null;
    this.refresh(true);
  }

  private removeEditor(): void {
    const ed = this.editor;
    if (!ed) return;
    if (ed.suggest) ed.suggest.close();
    if (ed.wrap.parentNode) ed.wrap.parentNode.removeChild(ed.wrap);
    this.editor = null;
  }

  /** Close the shared editor without committing (Esc), the focus going back to the cell. */
  endEdit(refocus: boolean): void {
    if (!this.editor) return;
    this.editor.done = true;
    this.removeEditor();
    if (refocus) this.focusCell();
  }

  // ------------------------------------------------------------ clipboard

  private onPaste(e: ClipboardEvent): void {
    if (this.editor) return; // the editor's own handler decides
    const text = e.clipboardData ? e.clipboardData.getData('text/plain') : '';
    if (!text) return;
    e.preventDefault();
    this.host.paste(text, this.active.row, this.active.col);
  }

  private onCopy(e: ClipboardEvent): void {
    if (this.editor || !e.clipboardData) return;
    const text = this.host.copyText();
    if (!text) return;
    e.preventDefault();
    e.clipboardData.setData('text/plain', text);
  }
}

/** A cell whose value is one of the device's names: an interface, a zone or a filter group. */
function picksName(col: GridColumn): boolean {
  return col.kind === 'place' || col.kind === 'group' || col.kind === 'iface';
}

/** An id as a CSS attribute value (ids hold letters, digits and a hyphen: anything else is dropped from the selector). */
function cssId(id: string | null): string {
  return (id || '').replace(/[^A-Za-z0-9_-]/g, '');
}
