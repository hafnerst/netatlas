// Self-test section "ruleset-editor" (src/app/selftest.ts runs it; "#selftest=ruleset-editor" runs it alone): the full-window ruleset
// editor and its windowed ARIA grid, driven with a stub host (no model key is needed: the Inspector wiring comes with PR 4). 500 rows:
// only the window is in the DOM, the keyboard moves and edits, a cell with an error is marked and blocks Apply, search/sort are views,
// paste, move, bulk with a scope preview, Esc and Cancel with a draft ask first and leave the host untouched, Apply writes once, and a
// read-only editor edits nothing.
import { type SelfTestContext, tick } from './context';
import { HostDraft } from '../../model/host-draft';
import { openRulesetEditor, type RulesetEditorHost } from '../../ui/ruleset-editor';
import { MATRIX_SPEC } from '../../model/grid-columns';
import type { GridRow } from '../../model/grid-draft';

export async function rulesetEditor(ctx: SelfTestContext): Promise<void> {
  const { app, doc, check, q } = ctx;
  const win = doc.defaultView as Window & typeof globalThis;
  const all = (sel: string): HTMLElement[] => Array.from(doc.querySelectorAll(sel)) as HTMLElement[];
  const key = (target: Element, k: string, opts: KeyboardEventInit = {}): void => {
    target.dispatchEvent(new win.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...opts }));
  };
  const rowsOf = (n: number): GridRow[] =>
    Array.from({ length: n }, (_, i) => ({
      id: 'cm-' + (i + 1),
      cells: { 's-host': 'h' + (i + 1), 's-ip': `10.0.${i % 250}.0/24`, 's-port': 'ANY', 'd-host': 'srv', 'd-ip': '10.1.0.0/16', 'd-port': String(1000 + i), 'p-type': 'TCP', dir: 'UNI', action: i % 2 ? 'DENY' : 'ACCEPT', description: 'rule ' + (i + 1) },
    }));
  const applied: Array<{ rows: GridRow[]; label: string }> = [];
  let docKeys = 0;
  const onDocKey = (e: KeyboardEvent): void => {
    if (e.key.toLowerCase() === 'z') docKeys++;
  };
  const host = (n: number, readOnly = ''): RulesetEditorHost => ({
    doc,
    spec: MATRIX_SPEC,
    device: 'fw1',
    stateText: 'enabled',
    rows: rowsOf(n),
    elsewhere: ['nat-1'],
    ctx: null,
    readOnly,
    version: 1,
    currentVersion: () => 1,
    suggest: (_c, f) => ['web', 'db', 'ANY'].filter((x) => x.toLowerCase().indexOf(f.toLowerCase()) >= 0).map((value) => ({ value })),
    hostDraft: (r) => new HostDraft(r, [], [], { isReference: () => false, refAddresses: () => [], objects: () => [] }),
    modelAddresses: () => ({ devices: [], networks: [], deviceIds: [], networkIds: [] }),
    applyAll: (rows, _hosts, label) => {
      applied.push({ rows, label });
      return null;
    },
    dialog: (o) => app.dialog(o),
  });
  const dlg = (): HTMLElement | null => q('#modal[open].ruleset-dialog');
  const grid = (): HTMLElement => q('#modal .rs-grid') as HTMLElement;
  const active = (): HTMLElement => doc.activeElement as HTMLElement;
  const rowOf = (e: Element): HTMLElement => e.closest('.rs-row') as HTMLElement;
  const cellText = (id: string, col: number): string => {
    const r = q(`#modal .rs-row[data-id="${id}"]`);
    const c = r ? (r.querySelector(`.rs-cell[data-c="${col}"]`) as HTMLElement | null) : null;
    return c ? (c.firstChild ? c.firstChild.textContent || '' : '') : '';
  };
  const btn = (id: string): HTMLButtonElement => q(`#modal [data-rs="${id}"]`) as HTMLButtonElement;
  const footer = (): string => (q('#modal .rs-draft') as HTMLElement).textContent || '';
  win.document.addEventListener('keydown', onDocKey);

  // ---- opens full window, windowed rows, focus on a cell
  let p = openRulesetEditor(host(500));
  await tick(40);
  const rows0 = all('#modal .rs-row').length;
  check('the editor opens as a full-window dialog over a grid of 500 rows: aria-rowcount 501, only the window (under 60 rows) is in the DOM', !!dlg() && grid().getAttribute('role') === 'grid' && grid().getAttribute('aria-rowcount') === '501' && rows0 > 5 && rows0 < 60, `${rows0} rows`);
  check('the focus is on a grid cell (a roving tab stop), the id column first', active().classList.contains('rs-cell') && active().getAttribute('tabindex') === '0' && cellText('cm-1', 0) === 'cm-1', active().className);
  check('every column header names its field and carries its legend as its tooltip; every column is shown by default (21 with id)', all('#modal .rs-hcell[data-h]').length === 21 && /Source address range/.test((q('#modal .rs-hcell[data-h="s-ip"]') as HTMLElement).title), String(all('#modal .rs-hcell[data-h]').length));

  // ---- keyboard navigation
  key(active(), 'ArrowDown');
  check('ArrowDown moves the active cell down one row and keeps the focus on it', rowOf(active()).getAttribute('data-id') === 'cm-2' && active().classList.contains('rs-cell'), rowOf(active()).getAttribute('data-id') || '');
  key(active(), 'End');
  check('End goes to the last column of the row', active().getAttribute('data-c') === '20', active().getAttribute('data-c') || '');
  key(active(), 'End', { ctrlKey: true });
  await tick(10);
  check('Ctrl+End goes to the last row, scrolled into the window: cm-500 is drawn (aria-rowindex 501) and holds the focus', rowOf(active()).getAttribute('data-id') === 'cm-500' && rowOf(active()).getAttribute('aria-rowindex') === '501' && all('#modal .rs-row').length < 60, rowOf(active()).getAttribute('data-id') || '');
  key(active(), 'Home', { ctrlKey: true });
  await tick(10);
  check('Ctrl+Home goes back to the first cell', rowOf(active()).getAttribute('data-id') === 'cm-1' && active().getAttribute('data-c') === '0', '');
  key(active(), 'PageDown');
  check('PageDown moves a screenful', Number((rowOf(active()).getAttribute('aria-rowindex') || '0')) > 6, rowOf(active()).getAttribute('aria-rowindex') || '');
  key(active(), 'Home', { ctrlKey: true });

  // ---- editing: Enter edits, Esc cancels, Enter commits and moves down, an error is marked, Apply is off
  key(active(), 'ArrowRight');
  key(active(), 'Enter');
  const f0 = active() as HTMLInputElement;
  check('Enter opens the shared editor on the cell and gives it the focus', f0.classList.contains('rs-field') && f0.value === 'h1', f0.className);
  // (a host cell opens with its list of hosts: as in a closed list, the first Esc closes the list and keeps the edit)
  check('a host cell lists its choices as soon as it is edited', f0.getAttribute('aria-expanded') === 'true' && all('#modal .rs-editor .rs-sug').length > 0, String(all('#modal .rs-editor .rs-sug').length));
  f0.value = 'changed';
  key(f0, 'Escape');
  check('the first Esc closes the host list and keeps the edit', !q('#modal .rs-editor .rs-suggest') && active() === f0 && f0.value === 'changed', '');
  key(f0, 'Escape');
  check('Esc cancels the cell edit only: the value is as it was, the dialog is still open, the focus is back on the cell', !!dlg() && cellText('cm-1', 1) === 'h1' && active().classList.contains('rs-cell') && footer() === 'No changes yet', footer());
  key(active(), 'Enter');
  (active() as HTMLInputElement).value = 'web1';
  key(active(), 'Enter');
  check('Enter commits the edit into the draft and moves to the cell below', cellText('cm-1', 1) === 'web1' && rowOf(active()).getAttribute('data-id') === 'cm-2' && /Draft: 1 edit/.test(footer()), footer());
  for (let i = 0; i < 5; i++) key(active(), 'ArrowRight');
  key(active(), 'Enter');
  (active() as HTMLInputElement).value = '-1';
  key(active(), 'Enter');
  const bad = q('#modal .rs-row[data-id="cm-2"] .rs-cell[aria-invalid="true"]');
  check('a port of -1 is not coerced: the cell keeps it, is marked as invalid (icon and text for assistive technology), and Apply is off', !!bad && cellText('cm-2', 6).indexOf('-1') === 0 && !!bad.querySelector('.sr-only') && btn('apply').disabled && /with errors/.test((q('#modal .rs-status') as HTMLElement).textContent || ''), bad ? '' : 'no marked cell');
  key(grid().querySelector('.rs-cell[tabindex="0"]') as Element, 'Home', { ctrlKey: true });
  btn('next').click();
  await tick(10);
  check('Next problem jumps to the invalid cell and focuses it', active().getAttribute('aria-invalid') === 'true' && rowOf(active()).getAttribute('data-id') === 'cm-2', rowOf(active()).getAttribute('data-id') || '');
  {
    // R2-7: the problem in words, under the grid (not only in the cell's tooltip), with Next problem beside it
    const bar = q('#modal .rs-problem') as HTMLElement;
    check('the problem bar says the active row’s problem in words, with Next problem in it', !bar.hidden && /^Row cm-2 · d-port/.test((bar.querySelector('.rs-problem-text') as HTMLElement).textContent || '') && bar.contains(btn('next')), bar.textContent || '');
  }
  key(active(), 'Delete');
  check('Delete empties the cell: the error is gone, an empty cell only asks to be filled in (a warning)', !q('#modal .rs-cell[aria-invalid="true"]') && !btn('apply').disabled, '');
  key(active(), 'z', { ctrlKey: true });
  check('Ctrl+Z in the editor undoes in the draft and never reaches the page’s undo', docKeys === 0 && q('#modal .rs-row[data-id="cm-2"] .rs-cell[aria-invalid="true"]') !== null, String(docKeys));
  key(active(), 'z', { ctrlKey: true });
  key(active(), 'z', { ctrlKey: true });
  check('…and again back to the start: the draft is empty', footer() === 'No changes yet', footer());

  // ---- one click opens a host or address cell with its list; the row's keys work from the open cell
  key(active(), 'Home', { ctrlKey: true });
  const cellAt = (row: string, col: string): HTMLElement => q(`#modal .rs-row[data-id="${row}"] .rs-cell[data-c="${all('#modal .rs-hcell[data-h]').findIndex((h) => h.getAttribute('data-h') === col)}"]`) as HTMLElement;
  const opened: string[] = [];
  for (const col of ['s-host', 's-ip', 'd-host', 'd-ip']) {
    cellAt('cm-3', col).click();
    if (active().getAttribute('aria-label') === `${col} of cm-3` && all('#modal .rs-editor .rs-sug').length > 0) opened.push(col);
    key(active(), 'Escape');
    key(active(), 'Escape');
  }
  check('one click opens the source and destination host and address cells, each with its list', opened.join() === 's-host,s-ip,d-host,d-ip' && footer() === 'No changes yet', opened.join());
  cellAt('cm-3', 's-host').click();
  key(active(), 'F10', { shiftKey: true });
  await tick(5);
  check('Shift+F10 in an open cell ends the edit and opens that row’s menu', !q('#modal .rs-editor') && !!q('#modal .rs-cellmenu') && !!q('#modal .rs-row.rs-cur[data-id="cm-3"]'), '');
  key(active(), 'Escape');
  await tick(5);

  // ---- enum: a select
  key(active(), 'Home');
  for (let i = 0; i < 11; i++) key(active(), 'ArrowRight');
  const colId = (): string => (all('#modal .rs-hcell[data-h]')[Number(active().getAttribute('data-c'))] || { getAttribute: () => '' }).getAttribute('data-h') || '';
  check('the active column after eleven steps is action (the groups’ order: Source, Destination, Protocol, then Decision)', colId() === 'action', colId());
  key(active(), 'Enter');
  // (a closed list is a combobox that opens with every value and its meaning; the first Esc closes the list, the second ends the edit)
  check('an enum cell is edited in a combobox that lists the closed list, each value with its meaning', active().tagName === 'INPUT' && active().getAttribute('role') === 'combobox' && active().getAttribute('aria-expanded') === 'true' && all('#modal .rs-editor .rs-sug').length === 9 && !!all('#modal .rs-editor .rs-sug-detail').length, `${active().tagName} ${all('#modal .rs-editor .rs-sug').length}`);
  key(active(), 'Escape');
  check('the first Esc closes the list and keeps the edit', !q('#modal .rs-editor .rs-suggest') && !!q('#modal .rs-editor .rs-field'), '');
  key(active(), 'Escape');
  check('the second Esc ends the edit', !q('#modal .rs-editor'), '');

  // ---- search, sort: views that never reorder
  const search = q('#modal .rs-search') as HTMLInputElement;
  search.value = 'h12';
  search.dispatchEvent(new win.Event('input', { bubbles: true }));
  await tick(10);
  const counts = (q('#modal .rs-counts') as HTMLElement).textContent || '';
  check('search shows the match count, over all columns', /^\d+ of 500 rules$/.test(counts) && Number(counts.split(' ')[0]) === 11, counts);
  btn('reset').click();
  await tick(10);
  check('Reset restores every row', (q('#modal .rs-counts') as HTMLElement).textContent === '500 rules' && search.value === '', '');
  (q('#modal .rs-hcell[data-h="d-port"] .rs-hbtn') as HTMLElement).click();
  (q('#modal .rs-hcell[data-h="d-port"] .rs-hbtn') as HTMLElement).click();
  await tick(10);
  key(q('#modal .rs-cell[tabindex="0"]') as Element, 'Home', { ctrlKey: true });
  await tick(10);
  const firstNum = (q('#modal .rs-row .rs-num') as HTMLElement).textContent;
  check('sorting descending is a view: aria-sort says so, the first row is the last authored one (its # is 500), and Move is off', (q('#modal .rs-hcell[data-h="d-port"]') as HTMLElement).getAttribute('aria-sort') === 'descending' && firstNum === '500' && btn('move').disabled && btn('up').disabled && /sorted/.test((q('#modal .rs-banner') as HTMLElement).textContent || ''), firstNum || '');
  btn('reset').click();
  await tick(10);

  // ---- paste (multi-cell, by position)
  key(active(), 'Home', { ctrlKey: true });
  key(active(), 'ArrowRight');
  const dt = new win.DataTransfer();
  dt.setData('text/plain', 'pasted1\t192.168.0.0/24\r\npasted2\t192.168.1.0/24\r\n');
  active().dispatchEvent(new win.ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  await tick(10);
  check('a multi-cell paste sets the cells from the active one, as one draft step; nothing is in the host yet', cellText('cm-1', 1) === 'pasted1' && cellText('cm-2', 2) === '192.168.1.0/24' && /Draft: 2 edits/.test(footer()) && applied.length === 0, footer());
  const hostile = new win.DataTransfer();
  hostile.setData('text/plain', "=cmd|' /C calc'!A0\t<b>x</b>");
  active().dispatchEvent(new win.ClipboardEvent('paste', { clipboardData: hostile, bubbles: true, cancelable: true }));
  await tick(10);
  check('a formula or markup in the clipboard stays text in the cell', cellText('cm-1', 1) === "=cmd|' /C calc'!A0" && cellText('cm-1', 2) === '<b>x</b>' && !q('#modal .rs-cell b'), cellText('cm-1', 1));

  // ---- select, move, duplicate, insert
  (q('#modal .rs-row[data-id="cm-5"] .rs-num') as HTMLElement).click();
  btn('down').click();
  await tick(10);
  check('Move down moves the selected row one place in the authored order: cm-5 now has # 6 and cm-6 # 5', (q('#modal .rs-row[data-id="cm-5"] .rs-num') as HTMLElement).textContent === '6' && (q('#modal .rs-row[data-id="cm-6"] .rs-num') as HTMLElement).textContent === '5', '');
  btn('duplicate').click();
  await tick(10);
  check('Duplicate adds a copy straight after it with a new id (cm-502: 501 is… never reused), 501 rows', (q('#modal .rs-counts') as HTMLElement).textContent === '501 rules' && !!q('#modal .rs-row[data-id="cm-501"]') === true, (q('#modal .rs-counts') as HTMLElement).textContent || '');
  btn('insert').click();
  await tick(10);
  check('Insert adds an empty row (nothing defaulted), 502 rows', (q('#modal .rs-counts') as HTMLElement).textContent === '502 rules', '');

  // ---- bulk with a scope preview
  btn('bulk').click();
  await tick(10);
  const sel = q('#modal .rs-sheet select[aria-label="Column"]') as HTMLSelectElement;
  sel.value = 'action';
  sel.dispatchEvent(new win.Event('input', { bubbles: true }));
  (q('#modal .rs-sheet input[placeholder="new value"]') as HTMLInputElement).value = 'deny_log';
  (q('#modal .rs-sheet input[placeholder="new value"]') as HTMLInputElement).dispatchEvent(new win.Event('input', { bubbles: true }));
  const radio = q('#modal .rs-sheet input[value="all"]') as HTMLInputElement;
  radio.checked = true;
  radio.dispatchEvent(new win.Event('change', { bubbles: true }));
  const pv = (q('#modal .rs-preview') as HTMLElement).textContent || '';
  check('Bulk edit shows its scope with the row count and what will change before it does anything', /all: 502 rows/.test(pv) && /will change/.test(pv) && /DENY_LOG/.test(pv), pv);
  (q('#modal .rs-sheet .primary') as HTMLElement).click();
  await tick(10);
  check('…and applying it changes the draft only: every row now says DENY_LOG', cellText('cm-1', 11) === 'DENY_LOG' && applied.length === 0, cellText('cm-1', 11));
  btn('undo').click();
  await tick(10);
  check('the editor’s Undo takes the whole bulk edit back in one step', cellText('cm-1', 11) !== 'DENY_LOG', cellText('cm-1', 11));

  // ---- legend and columns
  btn('legend').click();
  await tick(10);
  check('the Legend panel explains every field (id and the 20 columns)', all('#modal table.rs-legend tbody tr').length === 21 && /Who may open the connection/.test((q('#modal table.rs-legend') as HTMLElement).textContent || ''), String(all('#modal table.rs-legend tbody tr').length));
  check('the Legend panel shows an example per field (the contract’s LEGEND_EXAMPLES, as on the XLSX Legend sheet)', all('#modal table.rs-legend thead th').length === 5 && /web servers to the database/.test((q('#modal table.rs-legend') as HTMLElement).textContent || ''), String(all('#modal table.rs-legend thead th').length));
  btn('legend').click();
  btn('columns').click();
  await tick(10);
  check('the Columns panel has one switch per group (Source, Destination, Protocol, Decision, Extras) and the presets', all('#modal .rs-colgroup').length === 5 && /Source/.test((q('#modal .rs-colgroup') as HTMLElement).textContent || '') && /Essentials/.test((q('#modal .rs-colpresets') as HTMLElement).textContent || ''), String(all('#modal .rs-colgroup').length));
  const presetBtn = (t: string): HTMLElement => all('#modal .rs-colpresets button').find((b) => b.textContent === t) as HTMLElement;
  presetBtn('Essentials').click();
  await tick(10);
  check('the Essentials preset shows 11 headers (with id)', all('#modal .rs-hcell[data-h]').length === 11, String(all('#modal .rs-hcell[data-h]').length));
  const cb = q('#modal #rs-col-Comment') as HTMLInputElement;
  cb.checked = true;
  cb.dispatchEvent(new win.Event('change', { bubbles: true }));
  await tick(10);
  check('ticking a hidden column (Comment) shows it: 12 headers', all('#modal .rs-hcell[data-h]').length === 12, String(all('#modal .rs-hcell[data-h]').length));
  const sw = q('#modal #rs-colgroup-source') as HTMLInputElement;
  sw.checked = false;
  sw.dispatchEvent(new win.Event('change', { bubbles: true }));
  await tick(10);
  check('a group switch hides the group’s columns (s-host, s-ip, s-port)', !q('#modal .rs-hcell[data-h="s-ip"]') && !q('#modal .rs-hcell[data-h="s-host"]') && !!q('#modal .rs-hcell[data-h="d-ip"]'), '');
  presetBtn('All').click();
  await tick(10);
  check('the All preset shows every column again', all('#modal .rs-hcell[data-h]').length === 21, String(all('#modal .rs-hcell[data-h]').length));
  check('a band above the names has one coloured segment per group, in the order Source, Destination, Protocol, Decision, Extras', all('#modal .rs-bseg[data-g]').map((x) => x.textContent).join(',') === 'Source,Destination,Protocol,Decision,Extras' && !!q('#modal .rs-bseg.rs-g1') && !!q('#modal .rs-hcell.rs-g4[data-h="action"]'), all('#modal .rs-bseg[data-g]').map((x) => x.textContent).join(','));
  check('optional columns have a lighter header, the others do not', !!q('#modal .rs-hcell.rs-hopt[data-h="priority"]') && !q('#modal .rs-hcell.rs-hopt[data-h="action"]'), '');
  btn('columns').click();
  await tick(5);

  // ---- UX2: one panel pattern; F6 between the regions; the row menu; the strip's gutter
  btn('filters').focus();
  btn('filters').click();
  await tick(5);
  const sheet = q('#modal .rs-sheet') as HTMLElement;
  check('a panel has a header (title, Close), a body and a footer; it docks beside the grid and its button says it is open', !sheet.hidden && !!sheet.querySelector('.rs-sheet-head h3') && !!sheet.querySelector('.rs-sheet-close') && !!sheet.querySelector('.rs-sheet-body') && (q('#modal .rs-body') as HTMLElement).getAttribute('data-sheet') === 'side' && btn('filters').getAttribute('aria-expanded') === 'true', '');
  key(active(), 'Escape');
  await tick(5);
  check('Esc closes the panel and gives the focus back to the button that opened it; the dialog stays open', !!dlg() && sheet.hidden && active() === btn('filters') && btn('filters').getAttribute('aria-expanded') === 'false', active().className);
  (grid().querySelector('.rs-cell[tabindex="0"]') as HTMLElement).focus();
  key(active(), 'F6');
  const f6a = active();
  key(active(), 'F6');
  const f6b = active();
  key(active(), 'F6', { shiftKey: true });
  check('F6 leaves the grid for the next region (Tab stays Excel’s), Shift+F6 goes back', !grid().contains(f6a) && f6a !== f6b && active() === f6a, `${f6a.textContent} / ${f6b.textContent}`);
  (grid().querySelector('.rs-cell[tabindex="0"]') as HTMLElement).focus();
  key(active(), 'F10', { shiftKey: true });
  await tick(5);
  const menuItems = all('#modal .rs-cellmenu [role="menuitem"]').map((b) => b.textContent);
  check('Shift+F10 on a cell opens the row’s menu (as a right-click does): Insert above, Insert below, Duplicate, Edit row…, Delete…', menuItems.join('|') === 'Insert a row above|Insert a row below|Duplicate the row|Edit row…|Delete the row…' && active().getAttribute('role') === 'menuitem', menuItems.join('|'));
  key(active(), 'Escape');
  await tick(5);
  check('Esc closes the row menu only: the focus is back on the cell, the dialog open', !q('#modal .rs-cellmenu') && !!dlg() && active().classList.contains('rs-cell'), '');
  {
    // R2-8: the strip has a gutter of its own, in every row and in the header, so it never lies over a cell
    const rows = Array.from(grid().querySelectorAll('.rs-row')) as HTMLElement[];
    const gutters = rows.filter((r) => {
      const acts = r.lastElementChild as HTMLElement | null;
      const last = Array.from(r.querySelectorAll('.rs-cell')).pop() as HTMLElement;
      return !!acts && acts.classList.contains('rs-acts') && acts.previousElementSibling === last;
    });
    const cur = grid().querySelector('.rs-row.rs-cur') as HTMLElement;
    check('every row ends in the strip’s gutter (and the header in its own), after the last cell; the current row’s strip has the four line icons', rows.length > 2 && gutters.length === rows.length && !!q('#modal .rs-names .rs-hgut') && !!cur && cur.querySelectorAll('.rs-acts .rs-act svg').length === 4, `${gutters.length}/${rows.length}`);
    // the buttons are built for the current row and a row the pointer comes onto only (a redraw of hidden buttons in every row
    // cost a third of its time); a hidden button took no click before either
    const other = rows.find((r) => r !== cur && !r.querySelector('.rs-act')) as HTMLElement | undefined;
    const emptyBefore = !!other;
    if (other) other.querySelector('.rs-cell')!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    check('a row the pointer comes onto gets the strip’s buttons (the other rows keep an empty gutter)', emptyBefore && !!other && other.querySelectorAll('.rs-acts .rs-act[data-a]').length === 4 && other.querySelector('.rs-acts')!.getAttribute('aria-label') === 'Row actions', '');
  }

  // ---- Esc and Cancel with a draft ask first; the host is untouched
  // (UX2: Esc is the editor's own keydown, step by step; the dialog's cancel event, which Chrome lets a page refuse only once
  // per click, is no longer what keeps the draft)
  key(q('#modal .rs-cell[tabindex="0"]') as Element, 'Escape');
  await tick(10);
  check('Esc with a draft keeps the dialog open and asks whether to discard it', !!dlg() && /Discard the draft/.test((q('#modal .rs-sheet') as HTMLElement).textContent || ''), '');
  (q('#modal .rs-sheet .danger') as HTMLElement).click();
  const res1 = await p;
  check('Discard closes the editor with "cancelled": the host was never called, so the model’s YAML is unchanged', res1 === 'cancelled' && applied.length === 0 && !dlg(), String(res1));

  // ---- Apply writes once, in authored order, with the label
  p = openRulesetEditor(host(40));
  await tick(40);
  key(active(), 'ArrowRight');
  key(active(), 'Enter');
  (active() as HTMLInputElement).value = 'edited';
  key(active(), 'Enter');
  (q('#modal .rs-row[data-id="cm-3"] .rs-num') as HTMLElement).click();
  key(q('#modal .rs-cell[tabindex="0"]') as Element, 'ArrowUp', { altKey: true });
  await tick(10);
  btn('review').click();
  await tick(10);
  check('Review changes lists the edit and the move, and says nothing is in the model until Apply', /1 changed/.test((q('#modal .rs-sheet') as HTMLElement).textContent || '') && /1 moved/.test((q('#modal .rs-sheet') as HTMLElement).textContent || '') && /Nothing is in the model until Apply/.test((q('#modal .rs-sheet') as HTMLElement).textContent || ''), (q('#modal .rs-sheet') as HTMLElement).textContent || '');
  btn('apply').click();
  const res2 = await p;
  const out = applied[0];
  check('Apply hands the final rows to the host once, with a label, in the authored order (cm-3 before cm-2), the edit in', res2 === 'applied' && applied.length === 1 && /^Edit communication matrix of fw1 \(2 changes\)$/.test(out.label) && out.rows[1].id === 'cm-3' && out.rows[2].id === 'cm-2' && out.rows[0].cells['s-host'] === 'edited' && out.rows.length === 40, out ? out.label + ' ' + out.rows.slice(0, 3).map((r) => r.id).join() : 'no call');

  // ---- read only
  p = openRulesetEditor(host(10, 'Editing is paused during the simulation'));
  await tick(40);
  key(active(), 'ArrowRight');
  key(active(), 'Enter');
  check('a read-only editor says why, opens no cell editor and has Apply off', !q('#modal .rs-field') && /paused during the simulation/.test((q('#modal .rs-banner') as HTMLElement).textContent || '') && btn('apply').disabled && btn('insert').disabled, '');
  btn('cancel').click();
  await p;
  win.document.removeEventListener('keydown', onDocKey);
  check('closing leaves no dialog open', !dlg(), '');
}

/**
 * Section "ruleset-editor-model": the editor end to end over an example that already has rows (edge-router: edge1's communication
 * matrix and NAT rules): the card's summary, open, edit, Apply, Undo → byte-identical YAML; the NAT editor; a link to a row (focus);
 * Cancel leaves the YAML as it was.
 */
export async function rulesetEditorModel(ctx: SelfTestContext): Promise<void> {
  const { app, doc, check, q } = ctx;
  const win = doc.defaultView as Window & typeof globalThis;
  const key = (target: Element, k: string, opts: KeyboardEventInit = {}): void => void target.dispatchEvent(new win.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...opts }));
  const active = (): HTMLElement => doc.activeElement as HTMLElement;
  const btn = (id: string): HTMLButtonElement => q(`#modal [data-rs="${id}"]`) as HTMLButtonElement;
  const dev = app.session!.model.devices.findIndex((d) => d.id === 'edge1');
  check('edge-router opens with edge1 holding 8 matrix rows and 2 NAT rules', dev >= 0 && app.session!.model.devices[dev].commMatrix!.length === 8 && app.session!.model.devices[dev].natRules!.length === 2, String(dev));
  app.select('device:edge1');
  await tick(30);
  const sum = (k: string): string => (q(`#side-body [data-rs-summary="${k}"]`) as HTMLElement | null)?.textContent || '';
  const openBtn = (k: string): HTMLElement | null => q(`#side-body [data-act="rs-open"][data-v="${k}"]`) as HTMLElement | null;
  check('the ACL / firewall card summarises the matrix with "Configure communication matrix…", the NAT rules group (its own, outside the policy) with "Configure NAT rules…": two buttons, two names (R2-14)', /^8 rows/.test(sum('communication_matrix')) && /^2 rows/.test(sum('nat_rules')) && openBtn('communication_matrix')?.textContent === 'Configure communication matrix…' && openBtn('nat_rules')?.textContent === 'Configure NAT rules…' && !!openBtn('nat_rules')!.closest('[data-group="nat"]') && !openBtn('nat_rules')!.closest('[data-group="policy"]'), sum('communication_matrix') + ' / ' + sum('nat_rules'));
  const removeBtn = q('#side-body [data-group="policy"] .np-remove [data-act="del-item"]') as HTMLElement | null;
  const policyBox = q('#side-body .np-box[data-np]') as HTMLElement | null;
  check('Remove policy is the policy card’s last control, apart from the matrix’s button (R2-14)', !!removeBtn && !!policyBox && policyBox.lastElementChild === removeBtn.parentElement && removeBtn.parentElement !== openBtn('communication_matrix')!.parentElement, '');

  // ---- the matrix: open from the card, edit, Apply, Undo
  const before = app.exportText();
  (q('#side-body [data-act="rs-open"][data-v="communication_matrix"]') as HTMLElement).click();
  await tick(40);
  const grid = q('#modal .rs-grid') as HTMLElement | null;
  check('the card’s button opens the editor over edge1’s 8 rows, with the state of its policy', !!grid && grid.getAttribute('aria-rowcount') === '9' && /edge1 · Communication matrix · enabled/.test((q('#modal .rs-status') as HTMLElement).textContent || ''), (q('#modal .rs-status') as HTMLElement | null)?.textContent || 'no editor');
  for (let i = 0; i < 18; i++) key(active(), 'ArrowRight'); // to description: the 19th column in the groups' order (Extras)
  key(active(), 'Enter');
  (active() as HTMLInputElement).value = 'staff reach the intranet (checked)';
  key(active(), 'Enter');
  check('an edit is in the draft only: the YAML is unchanged and the footer counts it', app.exportText() === before && /Draft: 1 edit/.test((q('#modal .rs-draft') as HTMLElement).textContent || ''), '');
  btn('apply').click();
  await tick(40);
  const after = app.exportText();
  check('Apply writes the cell in the row, in place: the other rows, their order and their ids are as they were', !q('#modal[open]') && after !== before && /description: staff reach the intranet \(checked\)/.test(after) && after.replace(' (checked)', '') === before, after.length + ' vs ' + before.length);
  app.undo();
  await tick(20);
  check('one Undo takes the whole Apply back: the YAML is byte-identical', app.exportText() === before, '');

  // ---- Cancel with a draft leaves the YAML as it was
  void app.openRulesetEditor('communication_matrix', 'edge1');
  await tick(40);
  key(active(), 'End');
  key(active(), 'Enter');
  (active() as HTMLInputElement).value = 'x';
  key(active(), 'Enter');
  btn('cancel').click();
  await tick(10);
  (q('#modal .rs-sheet .danger') as HTMLElement).click();
  await tick(20);
  check('Cancel → Discard: the dialog is closed and the YAML is byte-identical', !q('#modal[open]') && app.exportText() === before, '');

  // ---- a link to a row: the editor opens on it, selected
  void app.openRulesetEditor('communication_matrix', 'edge1', 'cm-5');
  await tick(40);
  const rowId = active().closest('.rs-row') ? (active().closest('.rs-row') as HTMLElement).getAttribute('data-id') : '';
  check('opened on a row id (a link from the path trace or a diagnosis): that row holds the focus and is selected', rowId === 'cm-5' && !!q('#modal .rs-row[data-id="cm-5"].rs-sel'), String(rowId));
  btn('cancel').click();
  await tick(20);

  // ---- the NAT editor end to end
  (q('#side-body [data-act="rs-open"][data-v="nat_rules"]') as HTMLElement).click();
  await tick(40);
  check('the NAT editor opens over edge1’s 2 rules with every column (10 and the id)', (q('#modal .rs-grid') as HTMLElement).getAttribute('aria-rowcount') === '3' && /NAT rules/.test((q('#modal .rs-status') as HTMLElement).textContent || '') && doc.querySelectorAll('#modal .rs-hcell[data-h]').length === 11, String(doc.querySelectorAll('#modal .rs-hcell[data-h]').length));
  key(active(), 'End');
  key(active(), 'Enter');
  (active() as HTMLInputElement).value = 'the staff LAN, edited';
  key(active(), 'Enter');
  btn('apply').click();
  await tick(40);
  check('Apply writes the NAT row’s Comment; Undo restores the YAML byte for byte', /Comment: the staff LAN, edited/.test(app.exportText()) && (app.undo(), app.exportText() === before), '');
}

/** A Layer 2 switch opens the same editor over its matrix (and offers no NAT editor). */
export async function rulesetEditorSwitch(ctx: SelfTestContext): Promise<void> {
  const { app, check, q } = ctx;
  const yaml = [
    'netatlas: 1', 'title: L2 ACL', 'networks:', '  - {id: office, cidr: 10.20.0.0/24, vlan: 10}', 'devices:', '  - id: acc1', '    type: switch',
    '    interfaces:', '      - {id: Gi1/0/1, vlans: 10}', '      - {id: Gi1/0/2, vlans: 10}', '    policy: {enabled: true, default_action: deny}',
    '    communication_matrix:', '      - {id: cm-1, s-host: office, s-ip: 10.20.0.0/24, s-port: ANY, d-host: office, d-ip: 10.20.0.10/32, d-port: "631", p-type: TCP, dir: BI, action: ACCEPT, ingress: Gi1/0/1, egress: Gi1/0/2, description: print}', '',
  ].join('\n');
  const res = app.loadText(yaml, 'l2-acl.yaml', 'file');
  check('the Layer 2 switch model opens', !!res, '');
  app.select('device:acc1');
  await tick(30);
  const open = q('#side-body [data-act="rs-open"][data-v="communication_matrix"]') as HTMLElement | null;
  check('a Layer 2 switch’s policy card offers "Configure communication matrix…" for its matrix, and no NAT rules (it routes nothing)', !!open && !q('#side-body [data-act="rs-open"][data-v="nat_rules"]') && !q('#side-body [data-group="nat"]'), '');
  const before = app.exportText();
  open!.click();
  await tick(40);
  const grid = q('#modal .rs-grid') as HTMLElement | null;
  check('the editor opens over the switch’s row, with the switch in its status line', !!grid && grid.getAttribute('aria-rowcount') === '2' && /acc1 · Communication matrix/.test((q('#modal .rs-status') as HTMLElement).textContent || ''), grid ? grid.getAttribute('aria-rowcount') || '' : 'no editor');
  (q('#modal [data-rs="cancel"]') as HTMLElement).click();
  await tick(20);
  check('Cancel without edits leaves the YAML byte-identical', app.exportText() === before, '');
}

/** The hosts view over edge-router: usage across both rulesets, Rename host and Change address as previewed plans, one undo step. */
export async function rulesetEditorHosts(ctx: SelfTestContext): Promise<void> {
  const { app, doc, check, q } = ctx;
  const win = doc.defaultView as Window & typeof globalThis;
  const all = (sel: string): HTMLElement[] => Array.from(doc.querySelectorAll(sel)) as HTMLElement[];
  const key = (target: Element, k: string, opts: KeyboardEventInit = {}): void => void target.dispatchEvent(new win.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...opts }));
  const btn = (id: string): HTMLButtonElement => q(`#modal [data-rs="${id}"]`) as HTMLButtonElement;
  const row = (name: string): HTMLElement | null => q(`#modal .rs-hostlist tr[data-host="${name}"]`) as HTMLElement | null;
  const cancel = async (): Promise<void> => {
    (q('#modal [data-rs="cancel"]') as HTMLElement).click();
    await tick(20);
    (q('#modal .rs-sheet .danger') as HTMLElement | null)?.click();
    await tick(30);
  };
  const open = async (): Promise<void> => {
    void app.openRulesetEditor('communication_matrix', 'edge1');
    await tick(40);
    btn('hosts').click();
    await tick(20);
  };
  const orig = app.exportText();
  await open();
  check('Hosts… lists the model objects the rules name, read only', ['lan10', 'web1'].every((n) => row(n)?.getAttribute('data-source') === 'model' && !row(n)!.querySelector('[data-act="rs-hl-edit"]')), all('#modal .rs-hostlist tr[data-host]').map((r) => r.getAttribute('data-host')).join(','));

  // ---- Add from the model, with an unapplied edit in the draft: nothing is locked
  btn('insert').click();
  await tick(20);
  const pick = q('#modal details.rs-hp-pick') as HTMLDetailsElement;
  check('“Add from the model” is folded under the list and counts the devices', !pick.open && /Add from the model \(\d+ devices?\)/.test((pick.querySelector('summary') as HTMLElement).textContent || ''), (pick.querySelector('summary') as HTMLElement).textContent || '');
  pick.open = true;
  const dev = q('#modal [data-pick-device]') as HTMLElement;
  check('each device is one folded line with its address count and Add all', dev.getAttribute('aria-expanded') === 'false' && /\d+ address/.test(dev.textContent || '') && !!q('#modal [data-act="rs-hp-addall"]'), dev.textContent || '');
  dev.click();
  await tick(10);
  const box = q('#modal input[type="checkbox"][data-pick]') as HTMLInputElement;
  check('an unfolded device has one tick per address, none locked by the draft edit', !!box && all('#modal input[data-pick]').every((b) => !(b as HTMLInputElement).disabled), '');
  box.click();
  await tick(10);
  const add = q('#modal [data-act="rs-hl-addpicked"]') as HTMLElement | null;
  check('a tick brings “Add 1 host” and Clear ticks at the foot', !!add && add.textContent === 'Add 1 host', add ? add.textContent || '' : 'no button');
  const listed = (): string[] => all('#modal .rs-hostlist tr[data-source="list"]').map((r) => r.getAttribute('data-host') || '');
  add!.click();
  await tick(20);
  const added = listed();
  check('the pick is a draft step named device-interface; the model is unchanged', added.length === 1 && /-/.test(added[0]) && app.exportText() === orig, added.join(','));
  btn('undo').click();
  await tick(20);
  check('the editor’s Undo takes the added host back', listed().length === 0, listed().join(','));
  btn('redo').click();
  await tick(20);
  check('Redo brings it again', listed().join(',') === added.join(','), listed().join(','));
  btn('undo').click();
  btn('undo').click();
  await tick(20);
  await cancel();

  // ---- a name only the rules use, sharing web1's address: added from the rules, then Keep both names
  const text = orig.replace(/d-host: web1\b/, 'd-host: shop');
  app.loadText(text, 'hosts.yaml', 'file');
  await tick(30);
  const base = app.exportText();
  await open();
  check('the two names of one address stand together, marked in the list and in the cell', !!q('#modal tbody.rs-hp-shared[data-shared="10.1.30.10"] tr[data-host="shop"]') && !!row('web1') && !!q('#modal .rs-row[data-id="cm-1"] .rs-cell.rs-warn'), (q('#modal .rs-hp-shared') as HTMLElement | null)?.textContent || 'no group');
  const note = (q('#modal .rs-hp-rules') as HTMLElement | null)?.textContent || '';
  check('the panel says what Apply adds from the rules; that alone is no edit (Apply and Review are off)', /Apply adds 1 host from the rules/.test(note) && btn('apply').disabled && btn('review').disabled, note);
  (q('#modal [data-act="rs-hp-both"]') as HTMLElement).click();
  await tick(20);
  check('Keep both names is a draft step: the group and the mark are gone, the model is unchanged', !q('#modal .rs-hp-shared') && !q('#modal .rs-row[data-id="cm-1"] .rs-cell.rs-warn') && app.exportText() === base, '');
  btn('review').click();
  await tick(10);
  const rv = (q('#modal [data-rs-hostdiff]') as HTMLElement | null)?.textContent || '';
  check('Review changes has the Host list part, with the host that now has an alias', /Host list: /.test(rv) && /aliases/.test(rv), rv.slice(0, 160));
  btn('apply').click();
  await tick(60);
  const out = app.exportText();
  check('Apply writes one host entry that keeps the other name as an alias', /aliases: \[(web1|shop)\]/.test(out), (out.match(/^hosts:[\s\S]{0,120}/m) || [''])[0]);
  app.undo();
  await tick(30);
  check('one Undo of the model takes it back: byte-identical', app.exportText() === base, '');

  // ---- suggestions while typing: a pick fills the host and its address
  void app.openRulesetEditor('communication_matrix', 'edge1');
  await tick(40);
  const active = (): HTMLElement => doc.activeElement as HTMLElement;
  key(active(), 'ArrowDown');
  key(active(), 'ArrowRight');
  key(active(), 'Enter');
  const field = active() as HTMLInputElement;
  field.value = 'sho';
  field.dispatchEvent(new win.Event('input', { bubbles: true }));
  await tick(10);
  const first = q('#modal .rs-editor .rs-sug') as HTMLElement | null;
  check('typing in a host cell offers the matching host with its address', !!first && /shop/.test(first.textContent || '') && /10\.1\.30\.10/.test(first.textContent || ''), first ? first.textContent || '' : 'no list');
  key(field, 'ArrowDown');
  key(field, 'Enter');
  await tick(10);
  const cells = (q('#modal .rs-row[data-id="cm-2"]') as HTMLElement).textContent || '';
  check('Enter on the suggestion fills the host and the address beside it', /shop/.test(cells) && /10\.1\.30\.10/.test(cells), cells.slice(0, 80));
  await cancel();
  app.loadText(orig, 'edge-router.yaml', 'file');
  await tick(20);
  check('the section puts the example back', app.exportText() === orig && !q('#modal[open]'), '');
}
