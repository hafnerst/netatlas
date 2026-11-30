/**
 * In-browser end-to-end self-test, run by opening the built file with
 * "#selftest" appended to the URL (see scripts/browser-selftest.mjs).
 * It drives the real UI and DOM: loads every embedded example through the
 * same code paths as the file picker, switches views, and uses the editor
 * exactly like a user would (outline buttons, form fields, dialogs), then
 * checks what was drawn and what gets exported. It also verifies label
 * safety, error reporting and that the page made no network requests.
 */
import { Device, Interface, Model } from '../model/types';
import { ModelDoc } from '../editor/document';
import { DEVICE_TYPES } from '../model/device-types';
import { interfaceAddresses, interfaceVlanText, networkMembers } from '../model/derive';
import { contextState, relatedRefs, search, selectionContext } from '../model/queries';
import { addressInventory } from '../model/addresses';
import { strNode } from '../yaml/parse';
import { CHECKS } from '../analysis/checks';
import { addressingOverview } from '../analysis/addressing';
import { traceText } from '../analysis/trace';
import { addressingCsv } from '../ui/addressing';
import { spofCsv, spofRows } from '../ui/spof';
import { singlePointsOfFailure } from '../analysis/failure';
import { EXAMPLES } from '../generated/examples';
import { FIXTURES, INTERNAL_EXAMPLES } from '../generated/test-examples';
import { PNG_MAX_PIXELS, PNG_MAX_SIDE, WritableFile, pngScale, svgToPng } from '../ui/files';
import { App } from '../ui/app';
import { showDialog, showToast } from '../ui/dialogs';
import type { Experiment } from '../model/experiments';
import { SimAnimator } from '../ui/sim-anim';
import type { Activity } from '../analysis/sim/pacing';
import { contrast } from '../diagram/palette';
import { drawnProblems as drawnProblemsOf } from './drawn-check';
import { outlineStability } from './outline-check';
import { legendOf } from '../diagram/legend';
import { protocolEntriesOf } from '../analysis/sim/simulation';

interface Check {
  name: string;
  ok: boolean;
  detail?: string;
}

const tick = (ms = 0): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Every example the test build has: the public catalog, then the internal test examples. */
const ALL_EXAMPLES = EXAMPLES.concat(INTERNAL_EXAMPLES);

/** An example (public or internal) by its file name. */
function exampleNamed(name: string): { name: string; text: string } | undefined {
  return ALL_EXAMPLES.find((e) => e.name === name);
}

/** The refs Find lists for a query (all of them). */
function searchHits(model: Model, query: string): string[] {
  return search(model, query, 200).map((x) => x.ref);
}

export async function runSelfTest(app: App, doc: Document): Promise<Check[]> {
  const checks: Check[] = [];
  const check = (name: string, ok: boolean, detail?: string): void => {
    checks.push({ name, ok, detail });
    // if the run never finishes, the page still says how far it got — and the console (Chrome's log on stderr, which
    // scripts/browser-selftest.mjs reads when the browser has to be stopped)
    doc.body.setAttribute('data-selftest-last', `${checks.length}: ${name}`);
    console.info(`netatlas-selftest ${checks.length}: ${name}`);
  };
  const count = (sel: string): number => doc.querySelectorAll('#viewport ' + sel).length;
  const q = (sel: string): HTMLElement | null => doc.querySelector(sel) as HTMLElement | null;
  const click = (sel: string): void => {
    const b = q(sel);
    if (b) b.click();
  };
  /** type into an editor field and commit it (like pressing Enter) */
  const setField = async (sel: string, value: string): Promise<boolean> => {
    const i = q(sel) as HTMLInputElement | null;
    if (!i) return false;
    i.focus();
    i.value = value;
    i.dispatchEvent(new Event('change', { bubbles: true }));
    await tick();
    return true;
  };
  const answerDialog = async (value: string): Promise<boolean> => {
    await tick(10);
    const b = q(`#modal[open] [data-value="${value}"]`);
    if (b) b.click();
    await tick(10);
    return !!b;
  };
  /** layout status of a view, as tracked on the Auto-arrange group: "auto" | "manual" | "edited" ("pending" while a large view's is decided) */
  const status = (v: 'physical' | 'logical'): string => (q('#arrange-group') || { getAttribute: () => '' }).getAttribute('data-status-' + v) || '';
  const arrangeBtn = (s: string): HTMLButtonElement => q('#btn-arrange-' + s) as HTMLButtonElement;
  const STRATS = ['default', 'compact', 'structured'];
  /** what the Auto-arrange group shows for the view on screen: status, the option pressed (the strategy that matches), hover text, accessible description */
  const shown = (): { view: string; st: string; current: string; title: string; desc: string } => {
    const g = q('#arrange-group') as HTMLElement;
    const d = doc.getElementById(g.getAttribute('aria-describedby') || '');
    const cur = STRATS.map(arrangeBtn).find((b) => b.getAttribute('aria-pressed') === 'true');
    return { view: g.getAttribute('data-view') || '', st: g.getAttribute('data-status') || '', current: cur ? cur.getAttribute('data-strategy') || '' : '', title: g.title, desc: d ? d.textContent || '' : '' };
  };
  /** the message for a view arranged with Default (complete or filtered) */
  const AUTO_RE = /^The (filtered )?(physical|logical) view is arranged with Default/;
  const MANUAL_MSG = 'This view has manually adjusted positions. Each Auto-arrange option replaces them after a confirmation.';
  /**
   * The Auto-arrange options' look: 'done' = one option pressed (the matching one) and disabled, the others
   * available unless they give the same positions; 'todo' = nothing pressed, all three available;
   * 'pending' = the status is still being decided (a large view: App.updateLayoutStatus), never taken for 'todo'.
   */
  const arrangeLook = (): string => {
    if (!app.layoutStatusSettled()) return 'pending';
    const bs = STRATS.map(arrangeBtn);
    const pressed = bs.filter((b) => b.getAttribute('aria-pressed') === 'true');
    if (pressed.length === 1 && pressed[0].disabled && pressed[0].classList.contains('current') && bs.every((b) => b === pressed[0] || b.disabled === b.classList.contains('same'))) return 'done';
    if (!pressed.length && bs.every((b) => !b.disabled && !b.classList.contains('current'))) return 'todo';
    return 'other: ' + bs.map((b) => `${b.getAttribute('data-strategy')} pressed=${b.getAttribute('aria-pressed')} disabled=${b.disabled}`).join(', ');
  };
  /** the group shows `st` for `view`: pressed option, hover text, description and enabled states agree */
  const shows = (view: string, st: 'auto' | 'manual'): boolean => {
    const x = shown();
    const ok = st === 'auto' ? AUTO_RE.test(x.desc) && x.current === 'default' : x.desc === MANUAL_MSG && x.current === '';
    return x.view === view && x.st === st && ok && x.title === x.desc && x.st === status(view as 'physical' | 'logical') && arrangeLook() === (st === 'auto' ? 'done' : 'todo');
  };
  /**
   * What a reader would see as wrong in the drawn diagram, measured with the
   * browser's real font metrics (getBBox): text outside its box, overlapping
   * boxes, labels on top of each other or of a node, a shortened label.
   */
  const drawnProblems = (rootSel = '#viewport'): string[] => drawnProblemsOf(doc, rootSel);

  /**
   * The addresses and identifiers of the model that the diagram on screen
   * does not show as text (model/addresses.ts says which belong in which
   * view). A DNS name may continue on further lines; everything else is one
   * whole line.
   */
  const missingAddresses = (m: Model, view: 'physical' | 'logical'): string[] => {
    const lines: string[] = [];
    Array.prototype.forEach.call(doc.querySelectorAll('#viewport text'), (t: Element) => {
      const spans = t.querySelectorAll('tspan');
      if (spans.length) Array.prototype.forEach.call(spans, (x: Element) => lines.push(x.textContent || ''));
      else lines.push(t.textContent || '');
    });
    const all = '\n' + lines.join('\n') + '\n';
    const flat = lines.join('');
    return addressInventory(m)
      .filter((a) => a.views.indexOf(view) >= 0)
      .filter((a) => (a.field === 'dns_names' ? flat.indexOf(a.text) < 0 : all.indexOf(a.text) < 0))
      .map((a) => `${a.owner} ${a.field} "${a.text}"`);
  };

  let violations = 0;
  doc.addEventListener('securitypolicyviolation', () => violations++);
  // capture downloads instead of saving them
  const downloads: Array<{ name: string; text: string }> = [];
  /** downloaded pictures that are not text (PNG), by file name */
  const pictures = new Map<string, Blob>();
  const origCreate = URL.createObjectURL;
  const pendingBlobs: Blob[] = [];
  URL.createObjectURL = (b: Blob | MediaSource): string => {
    pendingBlobs.push(b as Blob);
    return 'blob:selftest';
  };
  const origClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement): void {
    const blob = pendingBlobs.shift();
    if (!blob) return;
    if (blob.type === 'image/png') {
      pictures.set(this.download, blob);
      downloads.push({ name: this.download, text: '' });
    } else void blob.text().then((text) => downloads.push({ name: this.download, text }));
  };
  const lastDownload = async (): Promise<{ name: string; text: string } | undefined> => {
    await tick(30);
    return downloads[downloads.length - 1];
  };

  // Most of the run is a browser without a save picker (like Firefox or Safari): Save model as… downloads a
  // copy, which the run captures. The picker path (a file the page may write) is checked with a stand-in below.
  app.fileAccess = { saveFile: null, openFile: null };

  try {
    const csp = doc.querySelector('meta[http-equiv="Content-Security-Policy"]');
    const policy = csp ? csp.getAttribute('content') || '' : '';
    check('CSP meta present and blocks network', /default-src 'none'/.test(policy) && /connect-src 'none'/.test(policy), policy);
    {
      const group = q('#arrange-group');
      const bs = STRATS.map(arrangeBtn);
      const rs = bs.map((b) => (b ? b.getBoundingClientRect() : null));
      check(
        'Auto-arrange: three options in the top toolbar (Default, Compact, Structured), visible and labelled as one group, disabled without a status until a model is open; no check mark or edit icon',
        !!group && !!group.closest('header.topbar') && /^Auto-arrange$/.test((q('#arrange-title') as HTMLElement).textContent || '') &&
          bs.every((b, i) => !!b && b.disabled && b.getAttribute('aria-pressed') === 'false' && !!rs[i] && rs[i]!.width > 30 && rs[i]!.height > 10 && rs[i]!.top < 60 && b.getAttribute('aria-label') === 'Auto-arrange: ' + b.textContent) &&
          bs.map((b) => b.textContent).join() === 'Default,Compact,Structured' && !q('.arrange-icon') && shown().st === '' && shown().desc === '' && !q('#layout-status') && !q('#btn-arrange') &&
          doc.querySelectorAll('header.topbar [data-view-btn]').length === 2,
        bs.map((b) => (b ? b.textContent + (b.disabled ? ' (disabled)' : '') : 'missing')).join(', '),
      );
    }

    // ------------------------------------------------ main menu (toolbar)
    const textsOf = (sel: string): string[] => Array.prototype.map.call(doc.querySelectorAll(sel), (e: Element) => (e.textContent || '').trim()) as string[];
    /** show the entries of every section of the model outline (the tests below pick entries from all of them) */
    const expandOutline = (): void => {
      for (let n = 0; n < 2 && q('#outline [data-section][data-folded="true"]'); n++) click('#outline [data-act="fold-all"]');
    };
    {
      const bar = 'header.topbar';
      const menuBtn = q('#menu-btn') as HTMLButtonElement | null;
      const menu = q('#main-menu') as HTMLElement | null;
      const direct = ['#btn-undo', '#btn-redo', '[data-view-btn="physical"]', '[data-view-btn="logical"]', '#btn-arrange-default', '#btn-arrange-compact', '#btn-arrange-structured', '#menu-btn', '#export-btn', '#find-btn', '#help-btn'];
      check(
        'toolbar: logo and version, the File, Export, Find and Help menus, and undo/redo, Physical/Logical and Auto-arrange as direct controls; no "Current model" button',
        !!q(bar + ' .brand svg') && /^v\d+\.\d+\.\d+/.test((q(bar + ' .brand .version') || { textContent: '' }).textContent || '') && !!menuBtn && /^File/.test((menuBtn.textContent || '').trim()) &&
          direct.every((d) => !!q(bar + ' ' + d) && !(q(bar + ' ' + d) as HTMLElement).closest('.dropdown') && (q(bar + ' ' + d) as HTMLElement).getBoundingClientRect().width > 10) &&
          !q('#btn-model') && !q('#model-badge') && !/Current model/.test((q(bar) as HTMLElement).textContent || ''),
      );
      check(
        'New, Open, Save, Save as, Close and the examples are grouped in the File menu and nowhere else in the toolbar',
        !!menu && menu.hidden && menuBtn!.getAttribute('aria-expanded') === 'false' && ['#btn-new', '#open', '#btn-save', '#btn-save-as', '#btn-close', '#menu-examples'].every((x) => !!q('#main-menu ' + x)) && !q('#btn-download') && !q('#examples') && !q(bar + ' select') &&
          doc.querySelectorAll(bar + ' > button, ' + bar + ' > .btn-group > button').length === 2,
        String(doc.querySelectorAll(bar + ' > button, ' + bar + ' > .btn-group > button').length),
      );
      click('#menu-btn');
      const entries = textsOf('#main-menu button');
      const mr = menu!.getBoundingClientRect();
      const labels = textsOf('#main-menu > button .mi-label');
      check(
        'the File menu opens under its button with consistently named entries: New model, Open model…, Save model, Save model as…, Close model, then the examples; without a model only New and Open are available',
        !menu!.hidden && menuBtn!.getAttribute('aria-expanded') === 'true' && mr.height > 100 && mr.top >= menuBtn!.getBoundingClientRect().bottom - 1 &&
          labels.join('|') === 'New model|Open model…|Save model|Save model as…|Close model' && /Ctrl\+S$/.test(entries[2]) && /Ctrl\+Shift\+S$/.test(entries[3]) &&
          entries.length === 5 + EXAMPLES.length && ['#btn-save', '#btn-save-as', '#btn-close'].every((x) => (q(x) as HTMLButtonElement).disabled && /Open or create a model first|Close the current model/.test(q(x)!.title)) &&
          q('#btn-save')!.nextElementSibling === q('#btn-save-as') && q('#btn-save-as')!.nextElementSibling === q('#btn-close') &&
          textsOf('#menu-examples .mi-label').join() === EXAMPLES.map((e) => e.name).join() && !q('#menu-examples .active-example') && /Examples/.test(q('#menu-examples-title')!.textContent || '') && EXAMPLES.length === 11 && !/editor-new-network|minimal-edited|metro-ring-arranged/.test(menu!.textContent || '') && !/editor-new-network|minimal-edited|metro-ring-arranged/.test(q('#empty')!.textContent || ''),
        entries.join(' | '),
      );
      menuBtn!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      const byEsc = menu!.hidden;
      click('#menu-btn');
      (q('#canvas') as unknown as Element).dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 9 }));
      const byOutside = menu!.hidden;
      menuBtn!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      const focused = doc.activeElement === q('#btn-new');
      (q('#btn-new') as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      const moved = doc.activeElement === q('#open');
      (q('#open') as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      check('the File menu closes with Escape and when something else is pressed; arrow keys open it and move between entries', byEsc && byOutside && focused && moved && menu!.hidden && doc.activeElement === menuBtn, `${byEsc} ${byOutside} ${focused} ${moved}`);
      // ------------------------------------------------ Export menu (nothing to export yet)
      {
        const exBtn = q('#export-btn') as HTMLButtonElement;
        const exMenu = q('#export-menu') as HTMLElement;
        const item = q('#btn-export-as') as HTMLButtonElement;
        const sub = q('#export-formats') as HTMLElement;
        click('#export-btn');
        const open = !exMenu.hidden && exBtn.getAttribute('aria-expanded') === 'true';
        const direct = (Array.prototype.filter.call(exMenu.children, (c: Element) => c.tagName === 'BUTTON') as HTMLElement[]).map((c) => (c.querySelector('.mi-label') as HTMLElement).textContent);
        check(
          'an Export menu sits next to File, built like it, with one entry "Export view as…" that is disabled while there is no diagram',
          !!exBtn && (q('#menu-btn') as HTMLElement).parentElement!.nextElementSibling === exBtn.parentElement && /^Export/.test((exBtn.textContent || '').trim()) && exBtn.className === (q('#menu-btn') as HTMLElement).className.replace(' active', '') + ' active' &&
            exMenu.className === menu!.className && exMenu.getAttribute('role') === 'menu' && open && direct.join('|') === 'Export view as…' && item.disabled && /Open or create a model first/.test(item.title) &&
            item.getAttribute('aria-haspopup') === 'menu' && item.getAttribute('aria-expanded') === 'false' && item.getAttribute('aria-controls') === sub.id && sub.hidden && sub.getAttribute('role') === 'menu' &&
            !q('#save-svg') && !/Save SVG/.test((q('main') as HTMLElement).textContent || '') && !/Save SVG/.test((q('header.topbar') as HTMLElement).textContent || ''),
          `${open} ${direct.join('|')} disabled=${item.disabled}`,
        );
        {
          // no model: the submenu cannot be opened, by pointer or by keyboard, and its formats are disabled too
          item.click();
          exBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
          const nowhere = doc.activeElement === exBtn;
          const formats = ['#btn-export-png', '#btn-export-svg'].map((x) => q(x) as HTMLButtonElement);
          check(
            'without a model the submenu stays closed and PNG and SVG are disabled',
            sub.hidden && item.getAttribute('aria-expanded') === 'false' && nowhere && !exMenu.hidden && formats.every((b) => !!b && b.disabled && /Open or create a model first/.test(b.title)) && formats.map((b) => (b.querySelector('.mi-label') as HTMLElement).textContent).join('|') === 'PNG|SVG' && !/PDF/i.test(exMenu.textContent || ''),
            `${sub.hidden} ${nowhere} ${!exMenu.hidden} ${formats.map((b) => b.disabled + ' ' + b.title).join(' / ')}`,
          );
          for (const b of formats) b.click();
        }
        const before = downloads.length;
        item.click();
        exBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        const closed = exMenu.hidden && exBtn.getAttribute('aria-expanded') === 'false';
        // one menu at a time, and the arrow keys move between the two menus
        click('#menu-btn');
        click('#export-btn');
        const oneOpen = menu!.hidden && !exMenu.hidden;
        exBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
        const toFile = !menu!.hidden && exMenu.hidden && doc.activeElement === q('#btn-new');
        (q('#btn-new') as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
        const toExport = menu!.hidden && !exMenu.hidden;
        (doc.activeElement as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        await tick(30);
        check('the disabled export does nothing; the Export menu closes with Escape; only one menu is open at a time and the left/right arrow keys switch between File and Export', downloads.length === before && closed && oneOpen && toFile && toExport && exMenu.hidden && menu!.hidden, `${downloads.length - before} ${closed} ${oneOpen} ${toFile} ${toExport}`);
      }

      // ------------------------------------------------ start screen
      {
        /** back to the start screen */
        const toStart = (): void => app.closeModel();
        const start = q('#empty') as HTMLElement;
        const shownNow = (e: HTMLElement | null): boolean => !!e && e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().height > 0;
        const newBtn = q('#new-empty') as HTMLButtonElement;
        const openBtn = q('#open-empty') as HTMLButtonElement;
        const pick = q('#start-example') as HTMLSelectElement;
        const loadBtn = q('#start-load') as HTMLButtonElement;
        const startText = (start.textContent || '').replace(/\s+/g, ' ').trim();
        check(
          'start screen: the NetAtlas name with its logo and one sentence about the tool',
          doc.body.getAttribute('data-state') === 'empty' && shownNow(start) && (q('#empty h1') as HTMLElement).textContent === 'NetAtlas' && parseFloat(doc.defaultView!.getComputedStyle(q('#empty h1') as Element).fontSize) >= 24 &&
            shownNow(q('#empty .start-brand svg') as unknown as HTMLElement) && (q('#empty .start-tagline') as HTMLElement).textContent === 'Create and explore network architecture diagrams, fully offline.' && doc.querySelectorAll('#empty p').length === 2,
          startText,
        );
        const options = Array.prototype.map.call(pick.options, (o: HTMLOptionElement) => o.textContent) as string[];
        check(
          'start screen: three ways to begin — New model, Open model… (also the drop target), Load example from a picker',
          /^New model/.test((newBtn.textContent || '').trim()) && /^Open model…/.test((openBtn.textContent || '').trim()) && /Choose a YAML file, or drop one here/.test(openBtn.textContent || '') && /drop one here/.test(openBtn.textContent || '') && openBtn.classList.contains('start-drop') &&
            doc.defaultView!.getComputedStyle(openBtn).borderTopStyle === 'dashed' && (q('#empty label[for="start-example"]') as HTMLElement).textContent === 'Load example' && options[0] === 'Choose an example…' && options.length === 1 + EXAMPLES.length &&
            options.indexOf('Private house — three floors, Wi-Fi on VLANs') === 5 && loadBtn.disabled && doc.querySelectorAll('#empty .start-card').length === 3 && [newBtn, openBtn, pick].every(shownNow),
          options.join(' | '),
        );
        check(
          'start screen: no row of example links, no file names, no fixtures, no long description; the privacy note is one short line',
          !q('#empty .linkish') && !q('#empty [data-example]') && !q('#empty a') && !/\.ya?ml/.test(startText.replace('YAML', '')) && !/editor-new-network|minimal-edited|metro-ring-arranged/.test(startText) &&
            !/Content-Security-Policy|physical|logical|GRE|IPsec/i.test(startText) && startText.length - options.join('').length < 260 && ((q('#empty .start-note') as HTMLElement).textContent || '').length < 50,
          `${startText.length - options.join('').length} characters besides the example names: ${startText}`,
        );
        // keyboard: every action is a native control, reachable with Tab in reading order
        const order = Array.prototype.filter.call(doc.querySelectorAll('#empty button, #empty select, #empty a, #empty input'), (e: HTMLElement) => e.tabIndex >= 0) as HTMLElement[];
        newBtn.focus();
        const focusable = doc.activeElement === newBtn;
        pick.focus();
        check(
          'start screen: all actions are keyboard-accessible (buttons and a select, in reading order, with visible names)',
          order.map((e) => e.id).join() === 'new-empty,open-empty,start-example,start-load' && focusable && doc.activeElement === pick && newBtn.tagName === 'BUTTON' && openBtn.tagName === 'BUTTON' && pick.tagName === 'SELECT' &&
            !!pick.labels && pick.labels.length === 1 && loadBtn.textContent === 'Load',
          order.map((e) => e.id).join(),
        );

        // New model: an empty model, and straight into the editor
        newBtn.click();
        await tick(10);
        check(
          'start screen → New model creates an empty model and opens it in the editor',
          doc.body.getAttribute('data-state') === 'loaded' && !shownNow(start) && !!app.mdoc && app.mdoc.origin === 'new' && app.mdoc.exportText() === 'netatlas: 1\ntitle: New network\n' && !!q('[data-tab="edit"].active') &&
            !!q('#side-body [data-p=\'["title"]\']') && !app.mdoc.dirty,
        );
        toStart();

        // Open model…: the file picker of the existing loader (this browser has no open picker of its own)
        const inputClick = HTMLInputElement.prototype.click;
        let pickerOpened = 0;
        HTMLInputElement.prototype.click = function (this: HTMLInputElement): void {
          if (this.id === 'file') pickerOpened++;
        };
        openBtn.click();
        await tick(10);
        HTMLInputElement.prototype.click = inputClick;
        check('start screen → Open model… opens the file picker (for .yaml / .yml files)', pickerOpened === 1 && /\.yaml/.test((q('#file') as HTMLInputElement).accept) && doc.body.getAttribute('data-state') === 'empty');

        // drag and drop: the page takes over every drag, so the browser never navigates to a dropped file
        const dragEvent = (type: string, files: File[], text?: string): DragEvent => {
          const dt = new DataTransfer();
          for (const f of files) dt.items.add(f);
          if (text !== undefined) dt.setData('text/plain', text);
          return new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt });
        };
        /** wait until a dropped file has been read and handled (reading a file is asynchronous) */
        // up to 5 s: reading a dropped file is asynchronous, and slow on a busy machine (CI runs browser suites side by side)
        const until = async (done: () => boolean): Promise<void> => {
          for (let n = 0; n < 500 && !done(); n++) await tick(10);
        };
        const idleBg = doc.defaultView!.getComputedStyle(openBtn).backgroundColor;
        const over = dragEvent('dragover', [new File(['x'], 'x.yaml')]);
        (q('#side') as HTMLElement).dispatchEvent(over);
        const marked = doc.body.classList.contains('dropping') && doc.defaultView!.getComputedStyle(openBtn).backgroundColor !== idleBg && doc.defaultView!.getComputedStyle(q('#drop-hint') as Element).display === 'none';
        doc.dispatchEvent(new DragEvent('dragleave', { bubbles: true }));
        check('dragging a file over the page marks the "Open model…" card as the drop target; the drag is taken over by the page', over.defaultPrevented && marked && !doc.body.classList.contains('dropping'), `${over.defaultPrevented} ${marked}`);

        const good = dragEvent('drop', [new File([exampleNamed('minimal.yaml')!.text], 'dropped.yaml', { type: 'application/yaml' })]);
        (q('header.topbar') as HTMLElement).dispatchEvent(good);
        await until(() => !!app.mdoc);
        check(
          'dropping a YAML file anywhere on the page opens it (the same loader as the file picker); the browser does not navigate; without a writable file handle Save model stays unavailable',
          good.defaultPrevented && !!app.mdoc && app.mdoc.fileName === 'dropped.yaml' && app.mdoc.origin === 'file' && app.mdoc.valid && doc.body.getAttribute('data-state') === 'loaded' && !app.linked && (q('#btn-save') as HTMLButtonElement).disabled && !(q('#btn-save-as') as HTMLButtonElement).disabled && app.fileState().kind === 'unlinked',
          `${good.defaultPrevented} ${app.mdoc ? app.mdoc.fileName + ' ' + app.mdoc.origin : 'no model'} ${doc.body.getAttribute('data-state')} files=${good.dataTransfer ? good.dataTransfer.files.length : -1}`,
        );
        toStart();

        const bad = dragEvent('drop', [new File(['netatlas: 1\ndevices:\n  - &x {id: a}\n'], 'broken.yaml')]);
        openBtn.dispatchEvent(bad);
        await until(() => doc.body.getAttribute('data-state') === 'error');
        const errText = (q('#errors') as HTMLElement).textContent || '';
        check(
          'an invalid file gives clear feedback: what could not be opened, where and why, and how to go on',
          bad.defaultPrevented && doc.body.getAttribute('data-state') === 'error' && !app.mdoc && shownNow(q('#errors')) && /Could not open broken\.yaml/.test(errText) && /line 3/i.test(errText) && /anchor/.test(errText) &&
            textsOf('#errors .error-actions button').join('|') === 'Open another model…|New model|Back to the start screen',
          errText.slice(0, 300),
        );
        const notYaml = dragEvent('drop', [new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0xff, 0xfe, 0x00, 0x01])], 'picture.png', { type: 'image/png' })]);
        doc.body.dispatchEvent(notYaml);
        await until(() => /picture\.png/.test((q('#errors') as HTMLElement).textContent || ''));
        const pngText = (q('#errors') as HTMLElement).textContent || '';
        click('#errors [data-act-top="start"]');
        check('a file that is not YAML at all is refused the same way, and "Back to the start screen" returns', notYaml.defaultPrevented && /Could not open picture\.png/.test(pngText) && doc.body.getAttribute('data-state') === 'empty' && shownNow(start) && !app.mdoc, pngText.slice(0, 200));
        const textDrop = dragEvent('drop', [], 'some text dragged from another window');
        (q('#canvas-wrap') as HTMLElement).dispatchEvent(textDrop);
        await tick(10);
        check('dropping something that is not a file (a link, text) changes nothing and says so', textDrop.defaultPrevented && doc.body.getAttribute('data-state') === 'empty' && /drop a YAML file/.test(q('#toast')!.textContent || '') && !(q('#toast') as HTMLElement).hidden);

        // Load example: choose, then load
        pick.value = '0';
        pick.dispatchEvent(new Event('change', { bubbles: true }));
        const browsing = doc.body.getAttribute('data-state') === 'empty' && !loadBtn.disabled;
        loadBtn.click();
        await tick(10);
        check('start screen → Load example: choosing enables "Load", and only "Load" (or Enter) opens the example', browsing && !!app.mdoc && app.mdoc.fileName === EXAMPLES[0].name && app.mdoc.origin === 'example' && pick.value === '' && loadBtn.disabled && !shownNow(start));
        toStart();
        pick.value = '2';
        pick.dispatchEvent(new Event('change', { bubbles: true }));
        pick.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
        await tick(10);
        check('… with the keyboard: Enter on the chosen example loads it', !!app.mdoc && app.mdoc.fileName === EXAMPLES[2].name);

        // replacing a model with unsaved changes is confirmed first, also for a dropped file
        app.mdoc!.setText(['title'], 'Unsaved work');
        const replacing = dragEvent('drop', [new File([EXAMPLES[0].text], 'other.yaml')]);
        doc.body.dispatchEvent(replacing);
        await tick(20);
        const asked = !!q('#modal[open]') && /Unsaved changes/.test(q('#modal')!.textContent || '') && /Opening the dropped file/.test(q('#modal')!.textContent || '');
        await answerDialog('cancel');
        await tick(30);
        check('a drop onto a model with unsaved changes asks first; Cancel keeps the model', replacing.defaultPrevented && asked && app.mdoc!.fileName === EXAMPLES[2].name && app.mdoc!.text(['title']) === 'Unsaved work' && app.mdoc!.dirty);
        app.mdoc!.undo();
        app.mdoc!.markSaved();

        // Export: enabled with a diagram, and it exports the view that is selected
        const item = q('#btn-export-as') as HTMLButtonElement;
        const sub = q('#export-formats') as HTMLElement;
        const exBtn = q('#export-btn') as HTMLButtonElement;
        const exMenu = q('#export-menu') as HTMLElement;
        const key = (target: HTMLElement, k: string): void => void target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
        (app as unknown as { updateChrome(): void }).updateChrome();
        {
          // pointer and touch: a press on the entry opens the submenu in place and keeps the menu; nothing depends on hovering
          click('#export-btn');
          for (const type of ['pointerenter', 'mouseenter', 'mouseover', 'pointermove']) item.dispatchEvent(new MouseEvent(type, { bubbles: true }));
          const notOnHover = sub.hidden;
          item.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
          const byPress = !sub.hidden && !exMenu.hidden && item.getAttribute('aria-expanded') === 'true';
          const sr = sub.getBoundingClientRect();
          const mr2 = exMenu.getBoundingClientRect();
          const inside = sr.height > 40 && sr.top >= item.getBoundingClientRect().bottom - 1 && sr.bottom <= mr2.bottom + 0.5 && sr.left >= mr2.left && sr.right <= mr2.right + 0.5 && mr2.right <= doc.documentElement.clientWidth;
          const sizes = ['#btn-export-png', '#btn-export-svg'].map((x) => (q(x) as HTMLElement).getBoundingClientRect().height);
          item.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
          const toggled = sub.hidden && !exMenu.hidden && item.getAttribute('aria-expanded') === 'false';
          item.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
          click('#export-btn');
          const collapsed = exMenu.hidden && sub.hidden && item.getAttribute('aria-expanded') === 'false';
          check(
            '"Export view as…" opens its submenu (PNG, SVG) when pressed, not on hover; the submenu opens inside the menu, within the window, with entries as tall as the other menu entries; pressing again closes it, and it is closed when the menu closes',
            notOnHover && byPress && inside && sizes.every((h) => Math.abs(h - item.getBoundingClientRect().height) < 0.5 || h >= 24) && sizes[0] === sizes[1] && toggled && collapsed,
            `${notOnHover} ${byPress} ${inside} ${sizes.join('/')} ${toggled} ${collapsed}`,
          );
          // keyboard: arrow down onto the entry, arrow right (or Enter/Space, a click without a pointer) opens and enters the submenu
          exBtn.focus();
          key(exBtn, 'ArrowDown');
          const onEntry = doc.activeElement === item && sub.hidden;
          key(item, 'ArrowDown');
          const staysOnEntry = doc.activeElement === item;
          key(item, 'ArrowRight');
          const entered = !sub.hidden && doc.activeElement === q('#btn-export-png');
          key(doc.activeElement as HTMLElement, 'ArrowDown');
          const toSvg = doc.activeElement === q('#btn-export-svg');
          key(doc.activeElement as HTMLElement, 'ArrowDown');
          const wraps = doc.activeElement === item;
          key(doc.activeElement as HTMLElement, 'ArrowUp');
          const back = doc.activeElement === q('#btn-export-svg');
          key(doc.activeElement as HTMLElement, 'ArrowLeft');
          const left = sub.hidden && doc.activeElement === item && !exMenu.hidden;
          item.click(); // Enter or Space on a button is a click without a pointer position
          const byEnter = !sub.hidden && doc.activeElement === q('#btn-export-png');
          key(doc.activeElement as HTMLElement, 'Escape');
          const escSub = sub.hidden && doc.activeElement === item && !exMenu.hidden;
          key(item, 'Escape');
          const escMenu = exMenu.hidden && doc.activeElement === exBtn;
          check(
            'keyboard: arrow keys reach "Export view as…"; arrow right, Enter or Space open the submenu and move into it; up/down move through PNG and SVG; arrow left or Escape return to the entry, Escape again closes the menu',
            onEntry && staysOnEntry && entered && toSvg && wraps && back && left && byEnter && escSub && escMenu,
            [onEntry, staysOnEntry, entered, toSvg, wraps, back, left, byEnter, escSub, escMenu].join(' '),
          );
        }
        const names: string[] = [];
        const same: boolean[] = [];
        for (const view of ['logical', 'physical']) {
          click(`[data-view-btn="${view}"]`);
          for (const fmt of ['svg', 'png']) {
            const b = q('#btn-export-' + fmt) as HTMLButtonElement;
            click('#export-btn');
            item.click();
            const enabled = !item.disabled && !b.disabled && !sub.hidden && new RegExp(view).test(item.title) && new RegExp(view).test(b.title);
            const expected = app.exportSvg();
            const had = downloads.length;
            b.click();
            const closedAtOnce = exMenu.hidden && sub.hidden;
            for (let n = 0; n < 300 && downloads.length === had; n++) await tick(10);
            const got = downloads.length > had ? downloads[downloads.length - 1] : undefined;
            names.push(got ? got.name : '?');
            const said = new RegExp(`Exported “datacenter-evpn-${view}\\.${fmt}”`).test(q('#toast')!.textContent || '');
            if (fmt === 'svg') same.push(enabled && closedAtOnce && said && !!got && got.text === expected && new RegExp(`Legend — ${view} view`).test(got.text) && new RegExp(`Networks — ${view} view`).test(got.text) && /class="svg-legend"/.test(got.text) && /class="svg-networks"/.test(got.text));
            else same.push(enabled && closedAtOnce && said && !!got && pictures.has(got.name) && pictures.get(got.name)!.size > 1000);
          }
        }
        check(
          'Export view as… → SVG / PNG exports whichever view is selected, named after the model and the view; the SVG has the same content as before (legend and Networks box); the menu closes and a message names the file',
          names.join() === 'datacenter-evpn-logical.svg,datacenter-evpn-logical.png,datacenter-evpn-physical.svg,datacenter-evpn-physical.png' && same.every((x) => x) && exMenu.hidden && downloads.length === downloads.filter((d) => d.name).length,
          names.join() + ' ' + same.join(),
        );
        check('the zoom bar has only zoom controls left, and Focus on the selection', textsOf('.zoombar button').join('|') === '+|−|Fit|◎ Focus' && !q('.zoombar #save-svg'), textsOf('.zoombar button').join('|'));
        toStart();
      }

      // ------------------------------------------------ File → Close model
      {
        const closeBtn = q('#btn-close') as HTMLButtonElement;
        const onStart = (): boolean => doc.body.getAttribute('data-state') === 'empty' && !app.mdoc && !app.session && (q('#empty') as HTMLElement).getBoundingClientRect().height > 0;
        const dialogText = (): string => (q('#modal[open]') ? q('#modal')!.textContent || '' : '');
        const buttons = (): string => textsOf('#modal[open] .modal-btns button').join('|');
        const choose = async (): Promise<void> => {
          click('#menu-btn');
          closeBtn.click();
          await tick(20);
        };

        // a clean model closes at once: a new model, an opened file and an example alike
        const clean: string[] = [];
        click('#btn-new');
        await tick(10);
        const enabled = !closeBtn.disabled;
        await choose();
        clean.push(`new:${!q('#modal[open]') && onStart()}`);
        await app.loadFile(new File([exampleNamed('minimal.yaml')!.text], 'mine.yaml'));
        await choose();
        clean.push(`file:${!q('#modal[open]') && onStart()}`);
        app.loadExample(0);
        await choose();
        clean.push(`example:${!q('#modal[open]') && onStart()}`);
        check('Close model is available once a model is open, and a model without unsaved changes closes at once and shows the start screen (new model, opened file, example)', enabled && closeBtn.disabled && clean.join() === 'new:true,file:true,example:true' && (q('#main-menu') as HTMLElement).hidden, clean.join());

        // unsaved changes: three choices. Cancel leaves the model and the editor untouched.
        await app.loadFile(new File([exampleNamed('minimal.yaml')!.text], 'mine.yaml'));
        app.select('device:r1');
        await setField('#side-body [data-p=\'["devices",0,"label"]\']', 'Router one');
        click('[data-view-btn="logical"]');
        const kept = app.mdoc;
        const stateBefore = [app.exportText(), app.session!.state.view, app.session!.state.selected, (q('[data-tab].active') as HTMLElement).getAttribute('data-tab'), kept!.canUndo(), (q('#side-body [data-p=\'["devices",0,"label"]\']') as HTMLTextAreaElement).value].join('|');
        const had = downloads.length;
        await choose();
        const asked = dialogText();
        const offered = buttons();
        check(
          'closing a model with unsaved changes asks: Cancel, Discard changes, or Save as and close… (the model is not linked to a file); in a browser without a save picker it says that a copy is downloaded first',
          /Close the model with unsaved changes\?/.test(asked) && offered === 'Cancel|Discard changes|Save as and close…' && /“mine\.yaml” has changes that have not been saved/.test(asked) && /“Save as and close…” downloads a copy of the model first \(this browser can’t save to a file you choose\)/.test(asked) &&
            !/save (it )?(back )?to the original|overwrite the original/i.test(asked),
          offered + ' // ' + asked,
        );
        await answerDialog('cancel');
        await tick(30);
        const stateAfter = [app.exportText(), app.session!.state.view, app.session!.state.selected, (q('[data-tab].active') as HTMLElement).getAttribute('data-tab'), app.mdoc!.canUndo(), (q('#side-body [data-p=\'["devices",0,"label"]\']') as HTMLTextAreaElement).value].join('|');
        check('Cancel leaves the model and the editor untouched (same model, still unsaved, same view, selection, tab and form; nothing downloaded)', app.mdoc === kept && kept!.dirty && stateAfter === stateBefore && downloads.length === had && doc.body.getAttribute('data-state') === 'loaded');
        // Escape is Cancel
        await choose();
        (q('#modal') as HTMLElement).dispatchEvent(new Event('cancel', { cancelable: true }));
        await tick(30);
        check('… and so does Escape', app.mdoc === kept && kept!.dirty && !q('#modal[open]'));

        // Save as and close: here a copy is downloaded first (the dialog says so, and that the opened file is not changed), then the start screen
        const yaml = app.exportText();
        await choose();
        await answerDialog('save');
        const copyText = dialogText();
        await answerDialog('download');
        for (let n = 0; n < 40 && downloads.length === had; n++) await tick(10);
        const got = downloads[downloads.length - 1];
        check(
          'Save as and close… downloads the current YAML as a copy (a new file, not the original name; the opened file is not changed) and then shows the start screen',
          downloads.length === had + 1 && !!got && got.name === 'mine-edited.yaml' && got.text === yaml && /label: Router one/.test(got.text) && onStart() && /Downloaded a copy, “mine-edited\.yaml”/.test(q('#toast')!.textContent || '') &&
            /can’t save to a file you choose/.test(copyText) && /“mine\.yaml” on your disk is not changed/.test(copyText) && /not linked to this model/.test(copyText),
          got ? got.name : 'no download',
        );

        // Discard changes: nothing is exported
        app.loadExample(2);
        app.mdoc!.setText(['title'], 'Changed example');
        (app as unknown as { updateChrome(): void }).updateChrome();
        await choose();
        const exampleText = dialogText();
        await answerDialog('discard');
        await tick(30);
        check('Discard changes closes without exporting; for an example the prompt does not talk about an opened file', onStart() && downloads.length === had + 1 && /“datacenter-evpn\.yaml” has changes/.test(exampleText) && /downloads a copy of the model first/.test(exampleText) && !/file you opened|on your disk/.test(exampleText), exampleText);
        // a new model that was edited is asked about too, and keeps its errors in view
        click('#btn-new');
        await tick(10);
        app.mdoc!.addEntity('relation');
        (app as unknown as { afterEdit(n?: string): void }).afterEdit();
        await choose();
        const newText = dialogText();
        await answerDialog('cancel');
        await tick(20);
        check('a new model with unsaved changes is asked about as well, and the prompt mentions its validation errors', /“new-network\.yaml” has changes/.test(newText) && /The model has \d+ validation errors?\./.test(newText) && !!app.mdoc && app.mdoc.origin === 'new');
        app.mdoc!.markSaved();

        // closing clears what belonged to the model, so the next one starts clean
        app.loadExample(0);
        click('[data-view-btn="logical"]');
        app.select('device:hq-rtr1');
        click('#outline [data-act="fold-all"]');
        click('#find-btn');
        click('#btn-outline-filter');
        const filter = q('#outline [data-t="outline-filter"]') as HTMLInputElement;
        filter.value = 'hq';
        filter.dispatchEvent(new Event('input', { bubbles: true }));
        (q('#search') as HTMLInputElement).value = 'hq';
        (q('#search') as HTMLInputElement).dispatchEvent(new Event('input', { bubbles: true }));
        (q('#opt-networks') as HTMLInputElement).click();
        click('#zoom-in');
        click('[data-tab="yaml"]');
        await choose();
        const gone = onStart() && doc.querySelectorAll('#viewport *').length === 0 && (q('#search') as HTMLInputElement).value === '' && (q('#search-results') as HTMLElement).hidden && doc.body.getAttribute('data-view') === 'none';
        app.loadExampleNamed('minimal.yaml');
        const foldedNow = (Array.prototype.map.call(doc.querySelectorAll('#outline [data-section]'), (e: Element) => e.getAttribute('data-section') + '=' + e.getAttribute('data-folded')) as string[]).join();
        check(
          'closing clears the selection and the view state: the next model opens in the physical view with nothing selected, no filter, default folding, all protocols and networks shown',
          gone && app.session!.state.view === 'physical' && app.session!.state.selected === null && app.session!.state.showNetworks && app.session!.state.hiddenProtocols.size === 0 && !(q('#outline .ol-ctx-hint') || { textContent: '' }).textContent &&
            !q('#outline [data-t="outline-filter"]') && !app.findOpen && foldedNow === 'device=false,link=true,network=false,relation=false,interconnect=false,group=false,protocol=true' && !q('[data-tab="yaml"].active') && !q('[data-tab="edit"].active') && !app.mdoc!.dirty,
          `${gone} ${app.session!.state.view} ${app.session!.state.selected} ${foldedNow}`,
        );
        app.closeModel();
      }

      // ------------------------------------------------ + Port Range
      {
        click('#btn-new');
        await tick(10);
        click('#outline [data-act="add-entity"][data-kind="device"]');
        await tick();
        const m = (): ModelDoc => app.mdoc as ModelDoc;
        const ports = (): string[] => m().result.model!.devices[0].interfaces.map((i) => i.id);
        const type = async (sel: string, value: string): Promise<void> => {
          const i = q(sel) as HTMLInputElement;
          i.value = value;
          i.dispatchEvent(new Event('input', { bubbles: true }));
          await tick();
        };
        const create = (): HTMLButtonElement => q('#modal[open] [data-value="create"]') as HTMLButtonElement;
        const preview = (): string => (q('#range-preview') || { textContent: '' }).textContent || '';
        const head = '#side-body [data-list="interfaces"] .sub-head';
        check(
          '"+ Port Range" sits beside "+ Interface" in the Physical interfaces section',
          textsOf(head + ' button').join('|') === '+ Interface|+ Port Range' && !q('#side-body [data-list="logical"] [data-act="add-range"]'),
          textsOf(head + ' button').join('|'),
        );
        click(head + ' [data-act="add-range"]');
        await tick(20);
        check(
          'it asks for From and To names; nothing can be created until the range is valid',
          /Add a range of physical interfaces/.test(q('#modal')!.textContent || '') && !!q('#range-from') && !!q('#range-to') && textsOf('#modal .range-form label').join('|') === 'From|To' && create().disabled && doc.activeElement === q('#range-from') &&
            q('#range-preview')!.getAttribute('data-state') === 'empty',
        );
        await type('#range-from', 'ge 1/1');
        await type('#range-to', 'ge 1/24');
        const list = (q('#range-preview .range-list') || { textContent: '' }).textContent || '';
        check(
          'the preview lists the ports that will be created before anything is committed (ge 1/1 … ge 1/24), and says how they are stored',
          q('#range-preview')!.getAttribute('data-state') === 'ok' && /^24 physical interfaces will be created:/.test(preview()) && list.split(', ').length === 24 && /^ge 1\/1, ge 1\/2, ge 1\/3,/.test(list) && /ge 1\/23, ge 1\/24$/.test(list) &&
            /the ids are ge-1\/1 … ge-1\/24/.test(preview()) && !create().disabled && create().textContent === 'Create 24 ports' && ports().length === 0 && m().canUndo() === 'Add device',
          preview(),
        );
        const errors: string[] = [];
        for (const [a, b] of [['ge 1/1', 'ge 2/24'], ['ge 1/24', 'ge 1/1'], ['uplink', 'ge 1/24'], ['p1', 'p5000']]) {
          await type('#range-from', a);
          await type('#range-to', b);
          errors.push(`${q('#range-preview')!.getAttribute('data-state')}:${create().disabled}:${preview()}`);
        }
        (q('#range-to') as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
        await tick(10);
        check(
          'invalid ranges show a clear error and cannot be created: different prefixes, reversed numbers, no port number, too large',
          errors.length === 4 && errors.every((x) => /^error:true:/.test(x)) && /must be the same in both names/.test(errors[0]) && /must be lower than the last/.test(errors[1]) && /does not end in a port number/.test(errors[2]) && /at most 256/.test(errors[3]) &&
            !!q('#modal[open]') && ports().length === 0,
          errors.join(' || '),
        );
        await answerDialog('cancel');
        await tick(20);
        check('Cancel creates nothing', ports().length === 0 && m().canUndo() === 'Add device' && !q('#modal[open]'));

        click(head + ' [data-act="add-range"]');
        await tick(20);
        await type('#range-from', 'ge 1/1');
        await type('#range-to', 'ge 1/24');
        create().click();
        await tick(30);
        const cards = (Array.prototype.map.call(doc.querySelectorAll('#side-body [data-list="interfaces"] > details.card'), (e: Element) => e.getAttribute('data-iface')) as string[]);
        const dev = m().result.model!.devices[0];
        check(
          'creating the range adds 24 physical interfaces in one undoable step, with nothing but an id and a label, shown in the usual alphabetical order',
          ports().length === 24 && ports()[0] === 'ge-1/1' && ports()[23] === 'ge-1/24' && dev.interfaces.every((i) => i.type === 'physical' && !i.addresses.length && /^ge 1\/\d+$/.test(i.label || '')) && dev.logical.length === 0 && m().result.model!.links.length === 0 &&
            m().valid && m().canUndo() === 'Add 24 ports' && cards.length === 24 && cards.slice(0, 3).join() === 'ge-1/1,ge-1/2,ge-1/3' && cards[9] === 'ge-1/10' && cards[23] === 'ge-1/24' &&
            /Physical interfaces \(24\)/.test(q('#side-body [data-list="interfaces"] h4')!.textContent || '') && /24 ports added/.test(q('#toast')!.textContent || '') && /- \{id: ge-1\/1, label: ge 1\/1\}/.test(app.exportText()),
          `${ports().length} ${m().canUndo()} ${cards.slice(0, 4).join()}`,
        );
        // the same range again is a duplicate; the single-interface action still works as before
        click(head + ' [data-act="add-range"]');
        await tick(20);
        await type('#range-from', 'ge 1/20');
        await type('#range-to', 'ge 1/30');
        const dup = preview();
        const dupDisabled = create().disabled;
        await answerDialog('cancel');
        await tick(20);
        click(head + ' [data-act="add-iface"]');
        await tick();
        check('a range that overlaps existing ports is rejected as a whole; "+ Interface" still adds a single interface', /Already on this device: ge 1\/20, ge 1\/21, ge 1\/22, ge 1\/23 and 1 more\. Nothing is created\./.test(dup) && dupDisabled && ports().length === 25 && ports()[24] === 'eth0' && m().canUndo() === 'Add interface', dup);
        // export -> reload, then undo
        const text = app.exportText();
        const back = ModelDoc.fromText(text, 'ports.yaml', 'file').doc as ModelDoc;
        m().undo();
        m().undo();
        (app as unknown as { afterEdit(n?: string): void }).afterEdit();
        check('the generated ports survive export → reload, and one undo removes the whole range', back.valid && back.exportText() === text && back.result.model!.devices[0].interfaces.length === 25 && back.result.model!.devices[0].interfaces[5].label === 'ge 1/6' && ports().length === 0);
        m().markSaved();
        app.closeModel();
      }

      // ------------------------------------------------ DHCP and DNS names
      {
        app.loadText(
          [
            'netatlas: 1',
            'devices:',
            '  - id: web1',
            '    interfaces:',
            '      - {id: eth0, label: Front, ip: [192.0.2.10/24, 2001:db8::10/64]}',
            '      - {id: eth1, ip: 198.51.100.10/24}',
            '      - eth2',
            '    logical_interfaces:',
            '      - {id: lo0, type: loopback, ip: 10.255.0.10/32}',
            '      - {id: vlan30, type: virtual}',
            '    dns_names:',
            '      - {name: mgmt.example.net, interfaces: [eth1]}',
            '',
          ].join('\n'),
          'dhcp.yaml',
        );
        await tick(10);
        click('#outline [data-act="select"][data-kind="device"][data-index="0"]');
        await tick(10);
        const m = (): ModelDoc => app.mdoc as ModelDoc;
        const inf = (id: string): Interface => m().result.model!.index.interfaces.get('web1:' + id) as Interface;
        const card = (id: string): string => `#side-body details.card[data-iface="${id}"]`;
        const sw = (id: string): HTMLElement => q(card(id) + ' [data-act="dhcp"]') as HTMLElement;
        const modal = (): string => (q('#modal[open]') || { textContent: '' }).textContent || '';
        const sections = textsOf('#side-body .inspector > section.sub h4');
        check(
          'every physical and logical interface except a loopback has a DHCP switch beside its addresses, off by default; DNS names follow the interface sections',
          (Array.prototype.map.call(doc.querySelectorAll('#side-body details.card > .field[data-dhcp] > label + [data-act="dhcp"]'), (b: Element) => (b.closest('details.card') as Element).getAttribute('data-iface')) as string[]).join() === 'eth0,eth1,eth2,vlan30' &&
            !q(card('lo0') + ' [data-act="dhcp"]') && !!q(card('lo0') + ' .field input.append') && !(q(card('lo0') + ' .field input.append') as HTMLInputElement).disabled &&
            Array.prototype.every.call(doc.querySelectorAll('#side-body [data-act="dhcp"]'), (b: Element) => b.getAttribute('aria-checked') === 'false' && b.getAttribute('role') === 'switch') &&
            !inf('eth2').dhcp && /^Physical interfaces/.test(sections[0]) && /^Logical interfaces/.test(sections[1]) && sections[2] === 'DNS names (1)',
          sections.join('|'),
        );
        const before = app.exportText();
        sw('eth1').click();
        await tick(20);
        const asked = modal();
        await answerDialog('cancel');
        await tick(10);
        check(
          'turning DHCP on for an interface with addresses asks first and lists the addresses and DNS names it deletes; Cancel changes nothing',
          /Turn DHCP on for “eth1”\?/.test(asked) && /198\.51\.100\.10\/24/.test(asked) && /mgmt\.example\.net — it has no other interface, so the name is deleted too/.test(asked) && app.exportText() === before && m().canUndo() === null && !inf('eth1').dhcp,
          asked,
        );
        sw('eth1').click();
        await tick(20);
        await answerDialog('dhcp');
        await tick(20);
        const field = q(card('eth1') + ' .field[data-dhcp]') as HTMLElement;
        const inputs = Array.prototype.slice.call(field.querySelectorAll('input')) as HTMLInputElement[];
        check(
          'confirming deletes the addresses and the association and turns DHCP on in one undo step; manual addresses are greyed out and disabled',
          inf('eth1').dhcp && !inf('eth1').addresses.length && m().result.model!.devices[0].dnsNames.length === 0 && m().canUndo() === 'Turn DHCP on' && m().valid &&
            field.getAttribute('data-dhcp') === 'on' && sw('eth1').getAttribute('aria-checked') === 'true' && inputs.length === 1 && inputs[0].disabled && !!field.querySelector('.list-ed.disabled') &&
            /DHCP/.test(q(card('eth1') + ' .card-title')!.textContent || '') && /no network and no VLAN can be derived/.test(q(card('eth1') + ' [data-derived="iface-vlan"]')!.textContent || ''),
          `${inf('eth1').dhcp} ${inputs.length} ${m().canUndo()}`,
        );
        // an interface without addresses or DNS names: nothing to lose, so nothing is asked
        sw('eth2').click();
        await tick(20);
        check('DHCP on for an interface with nothing to delete needs no confirmation', inf('eth2').dhcp && !q('#modal[open]') && m().canUndo() === 'Turn DHCP on');
        sw('eth1').click();
        await tick(20);
        const field2 = q(card('eth1') + ' .field[data-dhcp]') as HTMLElement;
        check(
          'turning DHCP off brings back manual editing, not the deleted addresses',
          !inf('eth1').dhcp && !inf('eth1').addresses.length && !q('#modal[open]') && field2.getAttribute('data-dhcp') === 'off' && !(field2.querySelector('input.append') as HTMLInputElement).disabled && m().canUndo() === 'Turn DHCP off',
        );
        // + DNS name
        click('#side-body [data-act="add-dns"]');
        await tick(20);
        const offered = Array.prototype.map.call(doc.querySelectorAll('#dns-ifaces input[type="checkbox"]'), (b: Element) => (b as HTMLInputElement).value) as string[];
        const labels = textsOf('#dns-ifaces label');
        const createBtn = (): HTMLButtonElement => q('#modal[open] [data-value="create"]') as HTMLButtonElement;
        const disabledFirst = createBtn().disabled;
        const nameIn = q('#dns-name') as HTMLInputElement;
        nameIn.value = 'api.example.com';
        nameIn.dispatchEvent(new Event('input', { bubbles: true }));
        for (const id of ['eth0', 'lo0']) {
          const b = q(`#dns-ifaces input[value="${id}"]`) as HTMLInputElement;
          b.checked = true;
          b.dispatchEvent(new Event('change', { bubbles: true }));
        }
        await tick();
        const preview = (q('#dns-preview') || { textContent: '' }).textContent || '';
        check(
          '"+ DNS name" offers the interfaces with DHCP off by name, says which are excluded, and notes that a name belongs to the interface, not one of its addresses',
          offered.join() === 'eth0,eth1,lo0,vlan30' && labels[0] === 'Front (eth0)' && /DHCP is on: eth2/.test(q('[data-dns-excluded]')!.textContent || '') && disabledFirst && !createBtn().disabled &&
            /eth0 has 2 addresses: the name belongs to the interface, not to one address/.test(preview),
          offered.join() + ' | ' + preview,
        );
        createBtn().click();
        await tick(30);
        const chips = textsOf('#side-body [data-dns="api.example.com"] [data-dns-iface]');
        check(
          'the name is stored once with both interfaces (by id), shown with their names',
          JSON.stringify(m().result.model!.devices[0].dnsNames.map((x) => [x.name, x.interfaces])) === '[["api.example.com",["eth0","lo0"]]]' && m().canUndo() === 'Add DNS name' &&
            chips.length === 2 && /^Front \(eth0\)/.test(chips[0]) && /^lo0/.test(chips[1]) && /DNS names \(1\)/.test(textsOf('#side-body section[data-list="dns-names"] h4')[0] || ''),
          chips.join('|'),
        );
        // DHCP on an associated interface: the association is part of the confirmation
        sw('eth0').click();
        await tick(20);
        const asked2 = modal();
        await answerDialog('cancel');
        await tick(10);
        // deleting an associated interface removes the association with it
        click(card('lo0') + ' [data-act="del-iface"]');
        await tick(20);
        const asked3 = modal();
        await answerDialog('delete');
        await tick(20);
        check(
          'enabling DHCP or deleting an interface names the DNS associations it removes; after deleting, no reference is left',
          /These associations are removed:\s*api\.example\.com/.test(asked2) && !/deleted too/.test(asked2) && /association with the DNS name api\.example\.com is removed/.test(asked3) &&
            JSON.stringify(m().result.model!.devices[0].dnsNames.map((x) => x.interfaces)) === '[["eth0"]]' && m().valid && !inf('lo0'),
          asked3,
        );
        const text = app.exportText();
        const back = ModelDoc.fromText(text, 'dhcp.yaml', 'file').doc as ModelDoc;
        check(
          'DHCP and DNS names survive export → reload',
          back.valid && back.exportText() === text && /- \{id: eth2, ipv4: dhcp\}/.test(text) && /dns_names:\n {6}- \{name: api\.example\.com, interfaces: \[eth0\]\}/.test(text),
          text,
        );
        m().markSaved();
        app.closeModel();
      }

      click('#menu-btn');
      {
        // one line per example: every entry as tall as a single line of the menu (its name never wraps)
        const items = Array.from(document.querySelectorAll('#menu-examples [data-example]')) as HTMLElement[];
        const line = parseFloat(getComputedStyle(items[0].querySelector('.mi-label') as HTMLElement).lineHeight) || 18;
        const tall = items.filter((b) => (b.querySelector('.mi-label') as HTMLElement).getBoundingClientRect().height > line * 1.5);
        check('the File menu lists each example on one line', items.length === EXAMPLES.length && tall.length === 0, tall.map((b) => b.textContent).join(', '));
      }
      click('#menu-examples [data-example="2"]');
      await tick(10);
      check('choosing an example from the menu loads it and closes the menu', menu!.hidden && !!app.mdoc && app.mdoc.fileName === EXAMPLES[2].name && !(q('#btn-save-as') as HTMLButtonElement).disabled, app.mdoc ? app.mdoc.fileName : 'nothing loaded');
      {
        // the loaded example is marked in the File menu, and so is whether its model was modified (also after undo / redo)
        const ex = (i: number): HTMLElement => q(`#menu-examples [data-example="${i}"]`) as HTMLElement;
        const exState = (i: number): string => `${ex(i).classList.contains('active-example')}/${ex(i).getAttribute('aria-current') || '-'}/${(ex(i).querySelector('.mi-state') as HTMLElement).textContent}/${ex(i).getAttribute('data-modified')}`;
        const others = (): boolean => EXAMPLES.every((_, i) => i === 2 || exState(i) === 'false/-//false');
        const loaded = exState(2);
        const saveOff = (q('#btn-save') as HTMLButtonElement).disabled && /not linked/.test(q('#btn-save')!.title) && app.fileState().kind === 'example' && /built-in example/.test(q('#status .file-state')!.textContent || '');
        app.mdoc!.setText(['title'], 'Minimal, edited');
        (app as unknown as { afterEdit(n?: string): void }).afterEdit();
        const edited = exState(2);
        const dot = q('#status .fname .mod-dot') !== null && q('#status .fname')!.getAttribute('data-modified') === 'true';
        app.undo();
        const undone = exState(2);
        const noDot = !q('#status .fname .mod-dot') && !app.mdoc!.dirty;
        app.redo();
        const redone = exState(2);
        app.undo();
        check(
          'File menu: the loaded example is marked (open), and separately whether its model is modified; undo back to the loaded state clears "modified", redo sets it again; Save model stays unavailable for an example',
          loaded === 'true/true/open/false' && edited === 'true/true/open · modified/true' && dot && undone === 'true/true/open/false' && noDot && redone === 'true/true/open · modified/true' && others() && saveOff && !app.mdoc!.dirty,
          [loaded, edited, undone, redone, String(saveOff)].join(' | '),
        );
      }

      // the model and its settings without a "Current model" button: the model panel stays, the settings open from the Edit tab
      // (minimal.yaml: two routers)
      app.loadExampleNamed('minimal.yaml');
      await tick();
      app.select('device:r1');
      await tick();
      const panel = (q('#outline') as HTMLElement).getBoundingClientRect();
      const listed = doc.querySelectorAll('#outline [data-ref]').length;
      app.select(null);
      await tick();
      click('[data-tab="edit"]');
      await tick();
      const settingsBtn = Array.prototype.find.call(doc.querySelectorAll('#side-body button'), (x: Element) => /Edit model settings/.test(x.textContent || '')) as HTMLElement | undefined;
      if (settingsBtn) settingsBtn.click();
      await tick();
      const head = (q('#side-body .insp-head') || { textContent: '' }).textContent || '';
      check(
        'without the "Current model" button the model stays open and visible (model panel with its entries, diagram), and its settings (title, description) open from the Edit tab',
        !q('#btn-model') && doc.body.getAttribute('data-state') === 'loaded' && panel.width > 100 && panel.height > 100 && listed >= 2 && count('g.device') === 2 && !!settingsBtn && !!q('[data-tab="edit"].active') && /^model/.test(head) && /Minimal example/.test(head) &&
          !!q('#side-body [data-p=\'["title"]\']') && !!q('#side-body [data-p=\'["description"]\']') && app.session!.state.selected === null,
        `${panel.width}x${panel.height} ${listed} ${head}`,
      );
      await setField('#side-body [data-p=\'["title"]\']', 'Renamed model');
      check('the title is edited there, and undo takes it back', (app.mdoc as ModelDoc).text(['title']) === 'Renamed model' && !!(app.mdoc as ModelDoc).canUndo() && !(q('#btn-undo') as HTMLButtonElement).disabled);
      check(
        'the model outline has no "Document" entry, and the interface says "model", not "document"',
        !q('#outline .ol-doc') && !q('#outline [data-kind="document"]') && !/Document/.test(q('#outline')!.textContent || '') && !/[Dd]ocument/.test(q('#side-body')!.textContent || '') && !/[Dd]ocument/.test(q('header.topbar')!.textContent || ''),
      );
      (app.mdoc as ModelDoc).markSaved();

      // ---------------------------------------------- collapsible outline sections
      app.loadExampleNamed('enterprise-wan.yaml');
      await tick();
      const m0 = app.session!.model;
      const sec = (k: string): HTMLElement => q(`#outline [data-section="${k}"]`) as HTMLElement;
      const folded = (): string => (Array.prototype.map.call(doc.querySelectorAll('#outline [data-section]'), (e: Element) => e.getAttribute('data-section') + '=' + e.getAttribute('data-folded')) as string[]).join();
      const shownIn = (k: string): number => sec(k).querySelectorAll('.ol-item').length;
      const toggle = (k: string): HTMLElement => sec(k).querySelector('[data-act="fold"]') as HTMLElement;
      check(
        'outline sections fold: Links and Protocols start folded to a heading with their count, the others are open',
        folded() === 'device=false,link=true,network=false,relation=false,interconnect=false,group=false,protocol=true' && shownIn('link') === 0 && shownIn('device') === m0.devices.length && new RegExp(`\\(${m0.links.length}\\)`).test(toggle('link').textContent || '') &&
          toggle('link').getAttribute('aria-expanded') === 'false' && toggle('device').getAttribute('aria-expanded') === 'true' && !!sec('link').querySelector('[data-act="add-entity"]'),
        folded(),
      );
      toggle('link').click();
      const opened = shownIn('link') === m0.links.length && toggle('link').getAttribute('aria-expanded') === 'true';
      toggle('device').click();
      check('a heading toggles its section; folding changes nothing in the model', opened && shownIn('device') === 0 && folded().indexOf('device=true,link=false') === 0 && !(app.mdoc as ModelDoc).dirty && (app.mdoc as ModelDoc).canUndo() === null, folded());
      click('#outline [data-act="fold-all"]');
      const allFolded = doc.querySelectorAll('#outline .ol-item').length === 0 && doc.querySelectorAll('#outline [data-section][data-folded="true"]').length === 7 && /Expand all/.test(q('#outline [data-act="fold-all"]')!.textContent || '');
      // what would be lost from view stays: the selected entry, and what is related to it as a count
      app.select('device:hq-rtr1');
      const selShown = textsOf('#outline .ol-item .ol-label').join() === 'hq-rtr1' && !!q('#outline .ol-item.ctx-selected');
      const relatedMark = (toggle('link').querySelector('.ol-related') || { textContent: '' }).textContent || '';
      check('"Collapse all" folds every section; a folded section still shows the selected entry and how many of its entries are related', allFolded && selShown && /^• \d+$/.test(relatedMark), `${allFolded} ${selShown} "${relatedMark}"`);
      app.select(null);
      // the filter (Find → Filter object list…) looks into folded sections
      click('#find-btn');
      click('#btn-outline-filter');
      const filter = q('#outline [data-t="outline-filter"]') as HTMLInputElement;
      filter.value = 'isp1';
      filter.dispatchEvent(new Event('input', { bubbles: true }));
      await tick();
      const found = textsOf('#outline .ol-item');
      const f2 = q('#outline [data-t="outline-filter"]') as HTMLInputElement;
      f2.value = '';
      f2.dispatchEvent(new Event('input', { bubbles: true }));
      await tick();
      check('the filter finds entries in folded sections', found.length >= 3 && found.every((x) => /isp1/i.test(x)) && doc.querySelectorAll('#outline .ol-item').length === 0, found.join(' | '));
      // errors inside a folded section are counted on its heading
      const broken = app.loadText('netatlas: 1\ndevices:\n  - {id: a, interfaces: [e0]}\nlinks:\n  - {id: l1, a: "a:e0", b: nowhere}\n', 'broken-link.yaml', 'file');
      const badge = (sec('link').querySelector('[data-act="fold"] .ol-badge.err') || { textContent: '' }).textContent || '';
      check('a folded section shows the number of problems inside it on its heading', broken.ok && badge === '1' && shownIn('link') === 0, badge);
      // adding to a folded section opens it
      sec('network').querySelector<HTMLElement>('[data-act="add-entity"]')!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerId: 4 }));
      await tick();
      check('"+ Add" on a folded section opens it and shows the new entry', sec('network').getAttribute('data-folded') === 'false' && shownIn('network') === 1);
      (app.mdoc as ModelDoc).markSaved();
      expandOutline();
      check('"Expand all" opens every section again', doc.querySelectorAll('#outline [data-section][data-folded="true"]').length === 0 && /Collapse all/.test(q('#outline [data-act="fold-all"]')!.textContent || ''));
    }

    // ------------------------------------------------ viewer: every example (public and internal)
    for (let i = 0; i < ALL_EXAMPLES.length; i++) {
      const ex = ALL_EXAMPLES[i];
      const file = new File([ex.text], ex.name, { type: 'application/yaml' });
      const res = await app.loadFile(file);
      check(`${ex.name}: loads via File API without errors`, res.ok && !res.errors.length, res.errors.map((e) => `line ${e.line}: ${e.message}`).join('; '));
      if (!res.ok || !app.session) continue;
      expandOutline();
      const m = app.session.model;

      click('[data-view-btn="physical"]');
      check(`${ex.name}: physical view draws every device and cable, no relations`,
        doc.body.getAttribute('data-view') === 'physical' && count('.device') === m.devices.length && count('.cable') === m.links.length && count('.rel') === 0 && count('.port:not(.opaque-port)') === m.links.length * 2,
        `${count('.device')}/${m.devices.length} devices, ${count('.cable')}/${m.links.length} cables`);
      check(`${ex.name}: loopbacks are not drawn as ports in the physical view`, count('.loop-chip') === 0);
      // stored layouts (the "…-arranged"/edited examples are arranged too) and auto layouts alike
      const physProblems = drawnProblems();
      check(`${ex.name}: physical view, measured in the browser: full text inside its boxes, no overlapping boxes, labels or text`, !physProblems.length, physProblems.slice(0, 5).join('; '));
      const physMissing = missingAddresses(m, 'physical');
      check(`${ex.name}: physical view shows every physical identifier and every address of a physical interface as text`, !physMissing.length, physMissing.slice(0, 5).join('; '));

      click('[data-view-btn="logical"]');
      const drawable = m.relations.filter((r) => new Set(r.endpoints.map((e) => e.device)).size >= 2).length;
      check(`${ex.name}: logical view draws relations, no cables`, doc.body.getAttribute('data-view') === 'logical' && count('g.rel') === drawable && count('.cable') === 0, `${count('g.rel')} / ${drawable}`);
      const tunnels = m.relations.filter((r) => r.category === 'tunnel').length;
      check(`${ex.name}: tunnels drawn as tubes`, count('g.rel.cat-tunnel .tube-outer') >= tunnels && count('g.rel.cat-tunnel .cable-line') === 0);
      const loops = m.devices.reduce((s, d) => s + Math.min(3, d.logical.filter((x) => x.type === 'loopback').length), 0);
      check(`${ex.name}: loopbacks shown as chips in the logical view`, count('.loop-chip') === loops, `${count('.loop-chip')} / ${loops}`);
      const logProblems = drawnProblems();
      check(`${ex.name}: logical view, measured in the browser: full text inside its boxes, no overlapping boxes, labels or text`, !logProblems.length, logProblems.slice(0, 5).join('; '));
      const logMissing = missingAddresses(m, 'logical');
      check(`${ex.name}: logical view shows every address, prefix, VLAN, VRF and tunnel endpoint as text`, !logMissing.length, logMissing.slice(0, 5).join('; '));

      const firstRel = m.relations[0];
      if (firstRel) {
        app.select('relation:' + firstRel.id);
        const keep = app.session.highlight() as Set<string>;
        const refs = Array.prototype.map.call(doc.querySelectorAll('#viewport [data-ref]'), (e: Element) => e.getAttribute('data-ref')) as string[];
        check(`${ex.name}: selecting a relation highlights it and dims exactly the unrelated items`,
          count('.selected') > 0 && count('.dim') === refs.filter((r) => !keep.has(r)).length);
        const insp = q('#side-body .inspector h3');
        check(`${ex.name}: selecting opens the object in the Edit inspector`, !!insp && (insp.textContent || '').length > 0 && !!q('#side-body .inspector [data-t="id"]'));
        click('[data-view-btn="physical"]');
        check(`${ex.name}: selection survives view switch`, app.session.state.selected === 'relation:' + firstRel.id);
        app.select(null);
      }
    }

    // ------------------------------------------------ static routes in the diagram and the Edit tab
    {
      app.loadExampleNamed('branch-routing.yaml');
      click('[data-view-btn="logical"]');
      await tick();
      const m = app.session!.model;
      const routeCount = m.devices.reduce((s, d) => s + d.routes.length, 0);
      const routeLines = (): number => doc.querySelectorAll('#viewport .route-table [data-ref^="route:"]').length;
      const txt = (sel: string): string => (q(sel) || { textContent: '' }).textContent || '';
      const boxOf = (id: string): string => {
        const r = (q(`#viewport g.device[data-ref="device:${id}"] .dev-box`) as unknown as SVGGraphicsElement).getBBox();
        return [r.x, r.y, r.width, r.height].map((v) => Math.round(v)).join(',');
      };
      const nhLines = count('.next-hop');
      check(
        'logical view: every static route is a line of its device’s route table (one table per VRF), with dotted next-hop lines to the interfaces of other devices',
        routeLines() === routeCount && count('.route-table') === 8 && nhLines === 13 && /Routes · VRF GUEST/.test(txt('#viewport')),
        `${routeLines()} / ${routeCount} lines, ${nhLines} next-hop lines`,
      );
      const before = boxOf('br-rtr');
      const routes = q('#opt-routes') as HTMLInputElement;
      check('the Routes switch is a logical-view filter, on by default', routes.checked && !routes.disabled && (routes.parentElement as HTMLElement).classList.contains('logical-only'));
      routes.click();
      await tick();
      check('Routes off: no route table and no next-hop line; the device boxes keep their size (nothing moves)', routeLines() === 0 && count('.next-hop') === 0 && boxOf('br-rtr') === before && !app.session!.state.showRoutes);
      const expOff = app.exportSvg();
      routes.click();
      await tick();
      check('Routes on again: tables and lines are back', routeLines() === routeCount && count('.next-hop') === nhLines);
      const exp = app.exportSvg();
      check(
        'an export shows what is on screen: the route tables, next-hop lines and their legend entries with Routes on, none of them with Routes off',
        /0\.0\.0\.0\/0 via 203\.0\.113\.5 AD 250/.test(exp) && /class="[^"]*next-hop/.test(exp) && /Static routes \(route table in the device, per VRF\)/.test(exp) && !/0\.0\.0\.0\/0 via 203\.0\.113\.5 AD 250/.test(expOff) && !/Static routes \(route table/.test(expOff),
      );
      // selecting a route: its line, its device, the interface of its next hop; the Edit tab opens its card
      app.select('route:br-rtr:1');
      click('[data-tab="edit"]');
      await tick();
      const card = q('#side-body details.route-card[open][data-route="1"]');
      const viaIn = card ? (card.querySelector('input[data-p$=\'"via"]\']') as HTMLInputElement | null) : null;
      check(
        'selecting a route marks it and its next hop, and opens its card in the Edit tab, marked as selected',
        !!card && card.classList.contains('sel-mark') && !!viaIn && /203\.0\.113\.5/.test(viaIn.value) &&
          !!q('#viewport [data-ref="route:br-rtr:1"].selected') && !!q('#viewport [data-ref="iface:isp-b-pe:ge-0/0/1"].hl'),
        card ? card.className + ' / ' + (card.textContent || '').slice(0, 200) : 'no card: ' + txt('#side-body').slice(0, 200),
      );
      // duplicate it (the copy is selected), change the copy's distance, undo
      const dupBtn = q('#side-body details.route-card[data-route="1"] [data-act="dup-route"]') as HTMLElement;
      dupBtn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerId: 5 }));
      await tick();
      const copies = (app.mdoc as ModelDoc).routeEntries(0).filter((e) => e.via === '203.0.113.5' && e.prefix === '0.0.0.0/0').length;
      await setField('#side-body details.route-card[open][data-route="2"] input[data-p=\'["devices",0,"routes",2,"distance"]\']', '240');
      check('Duplicate adds a copy right after the route and selects it; its fields edit the copy', copies === 2 && /distance: 240/.test(app.exportText()) && app.session!.state.selected === 'route:br-rtr:2');
      app.undo();
      app.undo();
      await tick();
      check('… and undo removes the edit and the copy again', (app.mdoc as ModelDoc).routeEntries(0).length === 6 && !/distance: 240/.test(app.exportText()));
      // "+ Route" on a host: a new, empty route to fill in; the check finds a next hop that is not connected
      app.select('device:pc1');
      click('[data-tab="edit"]');
      await tick();
      const add = q('#side-body [data-act="add-route"]') as HTMLElement;
      add.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerId: 6 }));
      await tick();
      const pcIndex = (app.mdoc as ModelDoc).findEntity('device', 'pc1')!.index;
      const base = `["devices",${pcIndex},"routes",1`;
      await setField(`#side-body input[data-p='${base},"prefix"]']`, '10.30.0.0/16');
      await setField(`#side-body input[data-p='${base},"via"]']`, '10.99.0.1');
      const f = (app.mdoc as ModelDoc).findings.filter((x) => x.check === 'route-nexthop-unresolved');
      const msg = txt('#side-body details.route-card[open]');
      check(
        '"+ Route" adds an empty route to the device; the fields write it; a next hop that is not connected is reported at the field (a consistency check) and listed in Problems',
        /routes:\n {6}- \{prefix: 0\.0\.0\.0\/0, via: 10\.20\.10\.1, name: default gateway\}\n {6}- \{prefix: 10\.30\.0\.0\/16, via: 10\.99\.0\.1\}/.test(app.exportText()) && f.length === 1 && /not in a network directly connected to pc1/.test(msg) && /Problems \(1\)/.test(q('[data-tab="problems"]')!.textContent || ''),
        msg,
      );
      click('[data-tab="problems"]');
      await tick();
      const item = q('#side-body .issue.error.clickable');
      check('the finding is in the Problems tab with its check id, and clicking it opens the route', !!item && /route-nexthop-unresolved/.test(item.textContent || ''));
      if (item) item.click();
      await tick();
      check('… the Edit tab shows that route’s card', !!q(`#side-body details.route-card[open][data-route="1"]`));
      app.undo();
      app.undo();
      app.undo();
      (app.mdoc as ModelDoc).markSaved();
    }

    // ------------------------------------------------ consistency checks: Problems tab, settings, fields
    {
      app.loadExampleNamed('consistency-checks.yaml');
      click('[data-view-btn="physical"]');
      click('[data-tab="problems"]');
      await tick();
      const md = (): ModelDoc => app.mdoc as ModelDoc;
      const items = (): HTMLElement[] => Array.from(doc.querySelectorAll('#side-body [data-problems="checks"] .issue')) as HTMLElement[];
      const all = md().findings.length;
      const ids = new Set(items().map((i) => i.getAttribute('data-check')));
      check(
        'Problems: the file’s own problems and the consistency checks are listed apart; the demo shows a finding of every check, each with its id, title, message and the objects it concerns',
        md().valid && !!q('#side-body [data-problems="format"]') && items().length === all && CHECKS.every((c) => ids.has(c.id)) &&
          items().every((i) => !!i.querySelector('.check-id') && !!i.querySelector('.check-title') && !!i.querySelector('.msg')) && !!q('#side-body [data-problems="checks"] .issue-objects [data-goto]'),
        `${items().length} of ${all}; missing: ${CHECKS.filter((c) => !ids.has(c.id)).map((c) => c.id).join(',')}`,
      );
      check('the severity of a finding is written, not only coloured', items().every((i) => /^(error|warning|info)$/.test((i.querySelector('.sev') || { textContent: '' }).textContent || '')));
      const warnings = md().findings.filter((f) => f.severity === 'warning').length;
      const wBtn = q('#side-body [data-problems-filter="warning"]') as HTMLElement;
      wBtn.click();
      await tick();
      const again = q('#side-body [data-problems-filter="warning"]') as HTMLElement;
      check(
        'the severity filter hides the warnings (a toggle button with aria-pressed, focus kept) and shows them again',
        items().length === all - warnings && again.getAttribute('aria-pressed') === 'false' && doc.activeElement === again && items().every((i) => !i.classList.contains('warning')),
        `${items().length} / ${all - warnings}`,
      );
      again.click();
      await tick();
      check('… all findings again', items().length === all && q('#side-body [data-problems-filter="warning"]')!.getAttribute('aria-pressed') === 'true');
      const ov = q('#side-body .pr-overrides');
      check('the checks the model changes are named: duplicate-mac as info', !!ov && ov.getAttribute('data-overrides') === 'duplicate-mac=info' && /duplicate-mac as info/.test(ov.textContent || ''));
      // an object a finding concerns: a click selects it
      const goto = q('#side-body [data-check="duplicate-router-id"] [data-goto="device:r2"]') as HTMLElement | null;
      if (goto) goto.click();
      await tick();
      check('an object named in a finding is a link that selects it', !!goto && app.session!.state.selected === 'device:r2');
      // the finding itself goes to its field
      click('[data-tab="problems"]');
      await tick();
      const mtuItem = q('#side-body .issue[data-check="link-mtu-mismatch"]') as HTMLElement;
      mtuItem.click();
      await tick();
      const mtuIn = q(`#side-body input[data-p$='"mtu"]']`) as HTMLInputElement | null;
      const mtuField = mtuIn ? (mtuIn.closest('.field') as HTMLElement) : null;
      check(
        'clicking a finding opens its object in the Edit tab; the field it concerns shows the message',
        app.session!.state.selected === 'iface:r1:e0' && !!mtuIn && mtuIn.value === '9000' && !!mtuField && /MTU 9000 at r1:e0, 1500 at r2:e0/.test(mtuField.textContent || ''),
        mtuField ? mtuField.textContent || '' : 'no MTU field',
      );
      // fix it in the field: the finding goes
      await setField(`#side-body input[data-p$='"mtu"]']`, '1500');
      check('editing the MTU to match removes the finding (one undo step)', !md().findings.some((f) => f.check === 'link-mtu-mismatch') && md().findings.length === all - 1);
      app.undo();
      await tick();
      // the model's check settings
      click('[data-tab="problems"]');
      await tick();
      click('#side-body [data-problems-settings]');
      await tick();
      const sel = (id: string): HTMLSelectElement | null => q(`#side-body [data-group="checks"] select[data-t="check-setting"][data-k="${id}"]`) as HTMLSelectElement | null;
      check(
        'the model settings list every check with its default and what this model makes of it',
        !!q('#side-body [data-group="checks"]') && doc.querySelectorAll('#side-body [data-group="checks"] select[data-t="check-setting"]').length === CHECKS.length && sel('duplicate-mac')!.value === 'info' && sel('lag-min-links')!.value === '' && !!sel('lag-min-links')!.getAttribute('aria-label'),
      );
      await setField('#side-body [data-group="checks"] select[data-k="lag-min-links"]', 'off');
      check('a check switched off writes the checks section and its findings go', /\nchecks:\n {2}duplicate-mac: info\n {2}lag-min-links: off\n/.test(app.exportText()) && !md().findings.some((f) => f.check === 'lag-min-links'), app.exportText().slice(-120));
      await setField('#side-body [data-group="checks"] select[data-k="lag-min-links"]', 'error');
      check('… another severity changes the findings’ severity', md().findings.filter((f) => f.check === 'lag-min-links').every((f) => f.severity === 'error') && /lag-min-links: error/.test(app.exportText()));
      app.undo();
      app.undo();
      await tick();
      check('… and undo restores the defaults', !/lag-min-links:/.test(app.exportText()) && md().findings.length === all);
      // a port's speed and duplex at a link end
      app.select('link:t4');
      click('[data-tab="edit"]');
      await tick();
      const lIndex = md().findEntity('link', 't4')!.index;
      const dpx = q(`#side-body select[data-t="end-duplex"][data-p='["links",${lIndex},"b"]']`) as HTMLSelectElement | null;
      const spd = q(`#side-body input[data-t="end-text"][data-p='["links",${lIndex},"b","speed"]']`) as HTMLInputElement | null;
      check('a link end has its port’s speed and duplex in the Edit tab', !!dpx && dpx.value === 'half' && !!spd && spd.value === '100M');
      await setField(`#side-body select[data-t="end-duplex"][data-p='["links",${lIndex},"b"]']`, 'full');
      await setField(`#side-body input[data-t="end-text"][data-p='["links",${lIndex},"b","speed"]']`, '1G');
      check(
        'setting them to match the other end clears the duplex and speed findings',
        !md().findings.some((f) => f.check === 'link-duplex-mismatch' || f.check === 'link-speed-mismatch') && /b: \{device: sw2, interface: p4, speed: 1G, duplex: full\}/.test(app.exportText()),
        app.exportText().match(/- id: t4[\s\S]{0,160}/)?.[0],
      );
      app.undo();
      app.undo();
      md().markSaved();
    }

    // ------------------------------------------------ Analyze → Addressing overview
    {
      app.loadExampleNamed('addressing.yaml');
      click('[data-view-btn="logical"]');
      await tick();
      const yamlBefore = app.exportText();
      const undoBefore = (q('#btn-undo') as HTMLButtonElement).disabled;
      const entry = q('#btn-addressing') as HTMLButtonElement;
      check('Analyze → Addressing is in the menu with its key, enabled with a model; it opens the workspace, not a dialog', !!entry && !entry.disabled && /^Addressing$/.test((entry.querySelector('.mi-label') as HTMLElement).textContent || '') && (entry.querySelector('.mi-hint') as HTMLElement).textContent === 'I' && entry.closest('#analyze-menu') !== null && !entry.hasAttribute('aria-haspopup'));
      click('#analyze-btn');
      entry.click();
      await tick();
      const dlgOpen = (): boolean => app.addressingOpen;
      const rows = (): HTMLElement[] => Array.from(doc.querySelectorAll(':is(#toolwin, [data-an-root]) .addr-row')) as HTMLElement[];
      const m = app.session!.model;
      const ov = addressingOverview(m);
      const listings = ov.vrfs.reduce((s, g) => s + g.networks.length, 0);
      check(
        'the overview lists the networks of each VRF (default table first) with prefix, VLAN, name, gateway / VIP, hosts, allocation, the next unallocated address and the unallocated ranges; the context line says what it evaluates; the filter has the focus',
        dlgOpen() && rows().length === listings && doc.querySelectorAll(':is(#toolwin, [data-an-root]) .addr-vrf').length === ov.vrfs.length && /Default table/.test(q(':is(#toolwin, [data-an-root]) .addr-vrf h3')!.textContent || '') &&
          ['Prefix', 'VLAN', 'Name', 'Gateway / VIP', 'Hosts', 'Allocated', 'Next unallocated', 'Unallocated in model'].every((h) => (q(':is(#toolwin, [data-an-root]) .addr-table thead')!.textContent || '').indexOf(h) >= 0) &&
          /^Result shown: Configured model · Entire architecture · computed \d\d:\d\d:\d\d$/.test(q(':is(#toolwin, [data-an-root]) .an-ctx-line')!.textContent || '') &&
          doc.activeElement === q('#addr-filter') && /10\.10\.10\.1/.test(q(':is(#toolwin, [data-an-root]) .addr-row[data-addr-net="corp"] .addr-gw')!.textContent || '') && /1\.2 %/.test(q(':is(#toolwin, [data-an-root]) .addr-row[data-addr-net="corp"]')!.textContent || '') && /× \/64/.test(q(':is(#toolwin, [data-an-root]) .addr-row[data-addr-net="corp6"]')!.textContent || ''),
        `${rows().length} rows / ${listings}`,
      );
      // utilization is text, not only a bar
      check('utilization is written as text (the bar is only decoration)', rows().every((r) => /%|\/64|\/\d+/.test((r.querySelector('.addr-util') as HTMLElement).textContent || '')) && Array.from(doc.querySelectorAll(':is(#toolwin, [data-an-root]) .addr-bar')).every((b) => b.getAttribute('aria-hidden') === 'true'));
      // filter
      const filter = q('#addr-filter') as HTMLInputElement;
      filter.value = 'srv';
      filter.dispatchEvent(new Event('input', { bubbles: true }));
      await tick();
      const shownIds = rows().map((r) => r.getAttribute('data-addr-net'));
      check('the filter narrows the rows (by member device here) and the status line says how many are shown; the focus stays in the filter', shownIds.join() === 'mgmt' && /^1 of \d+ network listings shown/.test(q('#addr-status')!.textContent || '') && doc.activeElement === filter, shownIds.join());
      filter.value = '';
      filter.dispatchEvent(new Event('input', { bubbles: true }));
      await tick();
      // sort
      (q(':is(#toolwin, [data-an-root]) [data-addr-sort="util"]') as HTMLElement).click();
      await tick();
      const th = (q(':is(#toolwin, [data-an-root]) [data-addr-sort="util"]') as HTMLElement).closest('th') as HTMLElement;
      const firstAsc = rows()[0].getAttribute('data-addr-net');
      (q(':is(#toolwin, [data-an-root]) [data-addr-sort="util"]') as HTMLElement).click();
      await tick();
      const th2 = (q(':is(#toolwin, [data-an-root]) [data-addr-sort="util"]') as HTMLElement).closest('th') as HTMLElement;
      check(
        'a column header sorts (aria-sort ascending, then descending on a second press), and keeps the focus',
        th.getAttribute('aria-sort') === 'ascending' && th2.getAttribute('aria-sort') === 'descending' && rows()[0].getAttribute('data-addr-net') !== firstAsc && doc.activeElement === q(':is(#toolwin, [data-an-root]) [data-addr-sort="util"]'),
      );
      (q(':is(#toolwin, [data-an-root]) [data-addr-sort="prefix"]') as HTMLElement).click();
      await tick();
      // members
      const tog = q(':is(#toolwin, [data-an-root]) .addr-row[data-addr-net="corp"] [data-addr-toggle]') as HTMLElement;
      const mrow = doc.getElementById(tog.getAttribute('aria-controls') as string) as HTMLElement;
      const hiddenBefore = mrow.hidden;
      tog.click();
      await tick();
      check(
        'a network’s members open below it (aria-expanded): device, interface, address, how it is obtained, DNS name',
        hiddenBefore && !mrow.hidden && tog.getAttribute('aria-expanded') === 'true' && /dist/.test(mrow.textContent || '') && /10\.10\.10\.3\/24/.test(mrow.textContent || '') && /How/.test(mrow.textContent || '') && /Configured/.test(mrow.textContent || ''),
      );
      tog.click();
      await tick();
      check('duplicates, overlaps and addresses in no network are listed', !!q(':is(#toolwin, [data-an-root]) [data-addr-list="duplicates"]') && !!q(':is(#toolwin, [data-an-root]) [data-addr-list="overlaps"]') && doc.querySelectorAll(':is(#toolwin, [data-an-root]) [data-addr-list="orphans"] li').length === ov.orphans.length && ov.orphans.length > 0);
      // the page does not scroll sideways (the tables do, inside their region)
      check('the window fits the browser window: no sideways scrolling of the page', doc.documentElement.scrollWidth <= doc.documentElement.clientWidth + 1 && !!q(':is(#toolwin, [data-an-root]) .addr-scroll[role="region"][aria-label]'));
      // CSV
      const csv = addressingCsv(ov);
      check('the table as CSV: a header and a line per listing', csv.split('\r\n').length === listings + 2 && /^vrf,prefix,vlan,name,network_id/.test(csv));
      // a click on a network selects it in the diagram beside the window, which stays open
      (q(':is(#toolwin, [data-an-root]) .addr-row[data-addr-net="corp"] [data-addr-goto="network:corp"]') as HTMLElement).click();
      await tick();
      check('clicking a network selects it in the diagram; Analyze stays in front beside it (its panels, not a modal dialog)', dlgOpen() && app.session!.state.selected === 'network:corp' && !(q('#modal') as HTMLDialogElement).open && app.workspace() === 'analyze' && doc.body.getAttribute('data-workspace') === 'analyze');
      // a row selected: its members, allocation and unallocated ranges on the right, the network marked in the diagram
      (q('[data-an-root] .addr-row[data-addr-net="corp"] td:nth-child(2)') as HTMLElement).click();
      await tick();
      check('Analyze workspace: a network’s row selected shows its details on the right (members, allocation, unallocated) and marks it in the diagram', app.analyzeSelection() === 'net:|corp' && /Members/.test(q('#ws-an-right #an-detail')!.textContent || '') && /10.10.10.3/.test(q('#ws-an-right #an-detail')!.textContent || '') && !!q('#viewport [data-ref="network:corp"].ws-sel'), app.analyzeSelection());
      await app.exitWorkspace();
      await tick();
      // the key I opens it again, with its state; Esc closes it and the focus returns
      app.select(null);
      (q('#canvas') as unknown as HTMLElement).focus();
      doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'i', bubbles: true }));
      await tick();
      check('the key I opens the overview', dlgOpen());
      (q('#addr-filter') as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await tick();
      check('Esc inside the panels (here: the filter) never leaves Analyze', dlgOpen());
      (q('#canvas') as unknown as HTMLElement).focus();
      // (layered: the network still selected from before — its evidence kept across leaving and coming back — is let go first)
      check('coming back keeps the network selected and its evidence on the right', app.analyzeSelection() === 'net:|corp' && !!q('#ws-an-right #an-detail[data-ev-kind="Network"]'), app.analyzeSelection());
      doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await tick();
      check('Esc in the diagram first lets the selected evidence go; Analyze stays', dlgOpen() && app.analyzeSelection() === '' && !!q('#ws-an-right .an-ev-empty'));
      (q('#canvas') as unknown as HTMLElement).focus();
      doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await tick();
      check('Esc in the diagram leaves it (the editing panels again); the model is unchanged and no undo step was added', !dlgOpen() && app.workspace() === 'edit' && !!q('#outline-body') && app.exportText() === yamlBefore && (q('#btn-undo') as HTMLButtonElement).disabled === undoBefore);
      // both themes: the overview is drawn with the theme's colours
      for (const theme of ['light', 'dark']) {
        app.theme.set(theme as 'light' | 'dark');
        void app.openAddressing();
        await tick();
        const cs = doc.defaultView!.getComputedStyle(q('#sim-dock') as HTMLElement);
        const link = doc.defaultView!.getComputedStyle(q(':is(#toolwin, [data-an-root]) .addr-row .ref') as HTMLElement).color;
        check(`${theme} theme: the overview uses the theme’s background and link colours`, cs.backgroundColor !== '' && link !== cs.backgroundColor && dlgOpen());
        await app.exitWorkspace();
        await tick();
      }
      // the Inspector offers the next free address
      app.select('iface:srv:eth0');
      click('[data-tab="edit"]');
      await tick();
      const nf = q('#side-body [data-next-free-field] select') as HTMLSelectElement | null;
      // (10.20.0.1 is the router's address in VRF MGMT on the same segment: one address space, so it is not offered)
      check('Edit tab: an interface offers the next unallocated address of a network of its VRF, not one another VRF uses on its segment', !!nf && Array.from(nf.options).some((o) => o.value === 'mgmt' && /→ 10\.20\.0\.2\/24/.test(o.textContent || '')), nf ? Array.from(nf.options).map((o) => o.textContent).join(' | ') : 'none');
      if (nf) {
        nf.value = 'mgmt';
        (q('#side-body [data-act="add-next-free"]') as HTMLElement).dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerId: 11 }));
        await tick();
      }
      check('“+ Add” appends that address to the interface (one undo step)', /- \{id: eth0, ip: \[10\.20\.0\.10\/24, 10\.20\.0\.2\/24\]/.test(app.exportText()) || /10\.20\.0\.2\/24/.test(app.exportText().slice(app.exportText().indexOf('id: srv'))), app.exportText().slice(app.exportText().indexOf('id: srv'), app.exportText().indexOf('id: srv') + 200));
      app.undo();
      await tick();
      check('… undo removes it', app.exportText() === yamlBefore);
      app.theme.set('dark');
      (app.mdoc as ModelDoc).markSaved();
    }

    // ------------------------------------------------ the command palette
    {
      app.loadExampleNamed('enterprise-wan.yaml');
      click('[data-view-btn="physical"]');
      await tick();
      const yamlBefore = app.exportText();
      const ctrlK = (): void => {
        doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true }));
      };
      const pin = (): HTMLInputElement => q('#palette-input') as HTMLInputElement;
      const type = async (v: string): Promise<void> => {
        pin().value = v;
        pin().dispatchEvent(new Event('input', { bubbles: true }));
        await tick();
      };
      const keyIn = async (k: string): Promise<void> => {
        pin().dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
        await tick();
      };
      const activeOpt = (): HTMLElement | null => (pin() ? doc.getElementById(pin().getAttribute('aria-activedescendant') || '') : null);
      (q('#btn-outline-filter') as HTMLElement).focus();
      ctrlK();
      await tick();
      const list = q('#palette-list');
      check(
        'Ctrl+K opens the command palette: a combobox with the focus, a listbox of results (the commands, by group, with their shortcuts), and a live count',
        app.paletteOpen && doc.activeElement === pin() && pin().getAttribute('role') === 'combobox' && pin().getAttribute('aria-controls') === 'palette-list' && !!list && list.getAttribute('role') === 'listbox' &&
          doc.querySelectorAll('#palette-list [role="option"]').length >= 20 && /results?\./.test(q('#palette-status')!.textContent || '') && /Ctrl\+S/.test(list.textContent || '') && !!activeOpt() && activeOpt()!.getAttribute('aria-selected') === 'true',
        `${doc.querySelectorAll('#palette-list [role="option"]').length} options; ${q('#palette-status') ? q('#palette-status')!.textContent : ''}`,
      );
      await type('adrsng');
      check('fuzzy matching: “adrsng” finds Addressing, highlighted first', /^Addressing/.test(activeOpt() ? activeOpt()!.textContent || '' : ''), activeOpt() ? activeOpt()!.textContent || '' : 'none');
      await type('exit focus');
      const disabled = q('#palette-list [role="option"][aria-disabled="true"]');
      check('an unavailable command is listed, disabled, with the reason', !!disabled && /Exit focus/.test(disabled.textContent || '') && /Unavailable: Focus mode is off/.test(disabled.textContent || ''));
      // a disabled command can't run: Enter on it says why and the palette stays
      const dIndex = Number(disabled!.getAttribute('data-index'));
      while (activeOpt() && Number(activeOpt()!.getAttribute('data-index')) !== dIndex) await keyIn('ArrowDown');
      await keyIn('Enter');
      check('… Enter on it runs nothing, the palette stays open and the reason is announced', app.paletteOpen && /unavailable: Focus mode is off/.test(q('#palette-status')!.textContent || ''));
      // an object: Enter selects it in the diagram and closes the palette
      await type('hq-rtr1');
      const first = activeOpt();
      check('objects are found by id (and label, address …): hq-rtr1 first, as a device', !!first && /hq-rtr1/.test(first.textContent || '') && /device/.test(first.textContent || ''), first ? first.textContent || '' : 'none');
      await keyIn('Enter');
      check('Enter selects the object in the diagram and closes the palette; the model is unchanged', !app.paletteOpen && app.session!.state.selected === 'device:hq-rtr1' && app.exportText() === yamlBefore);
      // a command: through the palette, the Logical view
      ctrlK();
      await tick();
      const recentHead = q('#palette-list .pal-head');
      check('reopened: the recent entries come first', !!recentHead && recentHead.textContent === 'Recent' && /hq-rtr1/.test((q('#palette-list [role="option"]') as HTMLElement).textContent || ''));
      await type('logical view');
      await keyIn('Enter');
      check('Enter runs a command: the Logical view is shown', !app.paletteOpen && app.session!.state.view === 'logical');
      // Esc closes it; the focus goes back
      (q('#btn-undo') as HTMLElement).focus();
      const opener = doc.activeElement;
      ctrlK();
      await tick();
      (q('#modal') as HTMLDialogElement).dispatchEvent(new Event('cancel', { cancelable: true }));
      await tick();
      check('Esc closes the palette and returns the focus', !app.paletteOpen && doc.activeElement === opener);
      // from the Find menu too
      click('#find-btn');
      (q('#btn-palette') as HTMLElement).click();
      await tick();
      check('Find → Command palette… opens it', app.paletteOpen);
      (q('#modal') as HTMLDialogElement).dispatchEvent(new Event('cancel', { cancelable: true }));
      await tick();
      check('the palette changed nothing in the model and added no undo step', app.exportText() === yamlBefore && (q('#btn-undo') as HTMLButtonElement).disabled);
    }

    // ------------------------------------------------ focus mode
    {
      app.loadExampleNamed('enterprise-wan.yaml');
      click('[data-view-btn="physical"]');
      await tick();
      const yamlBefore = app.exportText();
      const all = (): number => doc.querySelectorAll('#viewport g.device').length;
      const total = all();
      const posBefore = JSON.stringify(Array.from(app.session!.positionsFor('physical')));
      const zf = q('#zoom-focus') as HTMLButtonElement;
      check('Focus is unavailable without a selection, and says why', zf.disabled && /Select an object first/.test(zf.title), zf.title);
      app.select('device:hq-fw');
      await tick();
      check('with a selection, the Focus button under the diagram is available', !zf.disabled && /hq-fw/.test(zf.title), zf.title);
      doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'F', shiftKey: true, bubbles: true, cancelable: true }));
      await tick();
      const banner = q('#mode-banner') as HTMLElement;
      const shown = all();
      check(
        'Shift+F focuses on the selection: only it and what is one cable away are drawn; a banner names it, the hops, how many devices are shown and that positions are temporary',
        !banner.hidden && shown === 5 && shown < total && /Focus: hq-fw/.test(q('#mode-text')!.textContent || '') && /1 hop \(cables\)/.test(q('#mode-text')!.textContent || '') && /5 of 15 devices/.test(q('#mode-text')!.textContent || '') && /temporary and are not saved/.test(q('#mode-text')!.textContent || '') &&
          (q('#filter-hint') as HTMLElement).hidden && /5 of 15/.test(q('#devices-count')!.textContent || ''),
        `${shown}/${total} ${q('#mode-text')!.textContent}`,
      );
      check('the banner’s controls: one hop fewer is unavailable at 1, one more and Exit are available; Focus itself is unavailable (already focused)', (q('#focus-fewer') as HTMLButtonElement).disabled && !(q('#focus-more') as HTMLButtonElement).disabled && !(q('#focus-exit') as HTMLButtonElement).disabled && zf.disabled);
      (q('#focus-more') as HTMLElement).click();
      await tick();
      check('+ shows 2 hops: more devices', /2 hops/.test(q('#focus-hops')!.textContent || '') && all() > shown, `${all()}`);
      // the other view: hops along relations
      click('[data-view-btn="logical"]');
      await tick();
      check('in the logical view the hops follow relations', !banner.hidden && /\(relations\)/.test(q('#mode-text')!.textContent || '') && all() < total);
      // an export shows exactly what is drawn, and says it is a focus
      const svg = app.exportSvg();
      const drawn = all();
      const exported = new (doc.defaultView as Window & typeof globalThis).DOMParser().parseFromString(svg, 'image/svg+xml').querySelectorAll('g.device').length;
      check('an export shows exactly the focused part, with a “Focus” note in the picture', /class="export-note"[^>]*>Focus: hq-fw/.test(svg) && exported === drawn, `${exported} / ${drawn}`);
      // both themes: the banner is drawn in the theme's colours
      for (const theme of ['light', 'dark']) {
        app.theme.set(theme as 'light' | 'dark');
        await tick();
        const cs = doc.defaultView!.getComputedStyle(banner);
        check(`${theme} theme: the focus banner is drawn and readable`, cs.display !== 'none' && cs.color !== cs.backgroundColor && banner.getBoundingClientRect().height > 20);
      }
      check('focus mode changes nothing in the model and adds no undo step', app.exportText() === yamlBefore && (q('#btn-undo') as HTMLButtonElement).disabled);
      // Esc ends it: the complete diagram, positions unchanged
      click('[data-view-btn="physical"]');
      await tick();
      (q('#canvas') as unknown as HTMLElement).focus();
      doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await tick();
      check(
        'Esc exits focus (Analyze stays: a focus ends before it does): every device is back, at the positions it had; the focus banner row is gone; the selection stays',
        (q('#mb-focus') as HTMLElement).hidden && app.toolWindow() === 'focus' && all() === total && JSON.stringify(Array.from(app.session!.positionsFor('physical'))) === posBefore && app.session!.state.selected === 'device:hq-fw' && !app.session!.state.focus,
      );
      // through the palette as well
      app.runCommand('focus.enter');
      await tick();
      const viaCommand = !(q('#mb-focus') as HTMLElement).hidden;
      app.runCommand('focus.exit');
      await tick();
      check('Focus… and Exit focus are commands (menu, palette)', viaCommand && (q('#mb-focus') as HTMLElement).hidden && !!q('#btn-focus[data-command="focus.window"]') && !!q('#btn-focus-exit[data-command="focus.exit"]'));
      // the Focus window: the selection, 1–3 hops, Focus and Exit focus
      app.select('device:hq-fw');
      click('#analyze-btn');
      (q('#btn-focus') as HTMLElement).click();
      await tick();
      check(
        'Analyze → Focus… opens the Focus window: the selected object, the hops as a radio group (the hops in effect checked), Focus and Exit focus; with a selection it focuses at once',
        app.toolWindow() === 'focus' && /hq-fw/.test(q(':is(#toolwin, [data-an-root]) .focus-sel')!.textContent || '') && doc.querySelectorAll(':is(#toolwin, [data-an-root]) [role="radio"][data-focus-hops]').length === 3 && doc.querySelectorAll(':is(#toolwin, [data-an-root]) [data-focus-hops][aria-checked="true"]').length === 1 && new RegExp('^' + q(':is(#toolwin, [data-an-root]) [data-focus-hops][aria-checked="true"]')!.getAttribute('data-focus-hops') + ' hops?$').test(q('#focus-hops')!.textContent || '') && !banner.hidden && !(q('#focus-exit-w') as HTMLButtonElement).disabled,
      );
      (q(':is(#toolwin, [data-an-root]) [data-focus-hops="1"]') as HTMLElement).focus();
      (q(':is(#toolwin, [data-an-root]) [data-focus-hops="1"]') as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
      await tick();
      check('→ in the hops: 2 hops, at once in the diagram and the banner (the focus stays on the radio group)', /2 hops/.test(q('#focus-hops')!.textContent || '') && q(':is(#toolwin, [data-an-root]) [data-focus-hops="2"]')!.getAttribute('aria-checked') === 'true' && doc.activeElement === q(':is(#toolwin, [data-an-root]) [data-focus-hops="2"]'));
      (q('#focus-exit-w') as HTMLElement).click();
      await tick();
      check('Exit focus in the window: the complete diagram; the Focus tool stays and says focus mode is off', (q('#mb-focus') as HTMLElement).hidden && app.toolWindow() === 'focus' && /Focus mode is off/.test(q(':is(#toolwin, [data-an-root]) .focus-now')!.textContent || ''));
      app.closeToolWindow();
      app.select(null);
      (app.mdoc as ModelDoc).markSaved();
    }

    // ------------------------------------------------ the path tracer
    {
      app.loadExampleNamed('enterprise-wan.yaml');
      click('[data-view-btn="physical"]');
      await tick();
      const yamlBefore = app.exportText();
      const traced = (cls: string): string[] =>
        Array.from(doc.querySelectorAll('#viewport .' + cls))
          .map((e) => e.getAttribute('data-ref') || '')
          .filter((r, i, a) => a.indexOf(r) === i);
      // T opens the Analysis tab with the form; the selected device fills From
      app.select('device:muc-rtr');
      await tick();
      (q('#canvas') as unknown as HTMLElement).focus();
      doc.dispatchEvent(new KeyboardEvent('keydown', { key: 't', bubbles: true, cancelable: true }));
      await tick();
      const from = q('#trace-from') as HTMLInputElement;
      check(
        'T opens the Trace path window with its form: the selection fills From, the keyboard is in To',
        !!from && from.value === 'muc-rtr' && doc.activeElement === q('#trace-to') && app.analyzeTask() === 'communication' && q('[data-an-task="communication"]')!.getAttribute('aria-checked') === 'true' && !!q('label[for="trace-from"]') && !!q('label[for="trace-vrf"]') && !!q('label[for="trace-back"]'),
      );
      // an end that is not in the model: the form says why, nothing is traced
      const to = q('#trace-to') as HTMLInputElement;
      to.value = 'nowhere';
      to.dispatchEvent(new Event('input', { bubbles: true }));
      (q('#trace-go') as HTMLElement).click();
      await tick();
      check('an unknown destination is refused with the reason, at the field', /Destination: “nowhere” is no device/.test(q('#trace-error') ? q('#trace-error')!.textContent || '' : '') && (q('#trace-to') as HTMLElement).getAttribute('aria-invalid') === 'true' && (q('#mb-trace') as HTMLElement).hidden);
      // a real trace, with the return path
      app.setTraceForm({ from: 'muc-rtr:lan0', to: 'hq-log', back: true });
      (q('#trace-go') as HTMLElement).click();
      await tick();
      const text = q('#trace-text') ? q('#trace-text')!.textContent || '' : '';
      check(
        'Trace: the banner names the path, that it is reached, the equal-cost alternatives and the return path',
        !(q('#mode-banner') as HTMLElement).hidden && !(q('#mb-trace') as HTMLElement).hidden && /Path trace: muc-rtr:lan0 → hq-log · Reachable within scope: 2 evaluated paths reach hq-log:eno1/.test(text) && /return path: Reachable within scope: 1 evaluated path reaches muc-rtr:lan0/.test(text),
        text,
      );
      const mainSec = q(':is(#toolwin, [data-an-root]) [data-trace-path="trace-main"]') as HTMLElement;
      const hops = Array.from(mainSec.querySelectorAll('tr.hop-row:not(.hop-under)')) as HTMLElement[];
      const cells = (r: HTMLElement): string[] => Array.from(r.children).map((c) => (c.textContent || '').trim());
      const heads = Array.from(mainSec.querySelectorAll('thead th')).map((h) => h.textContent);
      check(
        'the result is a table, one row per hop: device, ingress and egress interface, addresses and next hop, the route or relation used, the encapsulation; under it the switches passed and the cables (here the tunnel’s declared underlay)',
        heads.join('|') === '#|Device|In|Out|Addresses|Route or relation|Encapsulation' && hops.length === 5 &&
          cells(hops[0])[1] === 'muc-rtr' && cells(hops[0])[3] === 'Tunnel10' && /out 172\.16\.10\.2 · next hop 172\.16\.10\.1/.test(cells(hops[0])[4]) && /OSPF route 10\.10\.20\.0\/24 over ospf-muc/.test(cells(hops[0])[5]) && /GRE over IPsec/.test(cells(hops[0])[6]) &&
          /cables l-hq-isp1, l-isp1-inet, l-muc-inet/.test((mainSec.querySelector('tr.hop-more') as HTMLElement).textContent || '') && cells(hops[3])[2] === 'Ethernet49' && /in 10\.0\.1\.2/.test(cells(hops[3])[4]) && !!mainSec.querySelector('caption.sr-only') && hops[0].firstElementChild!.getAttribute('scope') === 'row',
        `${hops.length} ${hops[0] ? cells(hops[0]).join(' | ') : ''}`,
      );
      check('the main path, the equal-cost alternative and the return path are sections of their own, each labelled, each with its end', /Reached: reached hq-log:eno1/.test(mainSec.querySelector('.trace-end')!.textContent || '') && /^Main path$/.test(q('#trace-main-h')!.textContent || '') && /^Equal-cost alternative 1$/.test(q('#trace-alt-1-h')!.textContent || '') && /^Return path$/.test(q('#trace-back-h')!.textContent || '') && (q('#trace-back-h') as HTMLElement).closest('section')!.querySelectorAll('tr.hop-row:not(.hop-under)').length === 5);
      // the diagram: the path, its alternative, the rest dimmed
      const main = traced('trace-main');
      const alt = traced('trace-alt');
      check(
        'physical view: the path’s devices and cables (down to the internet underneath the tunnel) are marked; the equal-cost alternative is marked apart; the rest is dimmed',
        (q('#canvas') as unknown as Element).classList.contains('has-trace') &&
          ['device:muc-rtr', 'device:hq-rtr1', 'device:hq-fw', 'device:hq-core1', 'device:hq-log', 'link:l-hq-isp1', 'link:l-muc-inet', 'link:l-fw-core1', 'link:l-acc-log'].every((r) => main.indexOf(r) >= 0) &&
          alt.indexOf('device:hq-core2') >= 0 && alt.indexOf('link:l-fw-core2') >= 0 && main.indexOf('device:hq-core2') < 0 &&
          doc.querySelectorAll('#viewport .trace-off[data-ref="device:ham-rtr"]').length > 0,
        `main ${main.join(' ')} | alt ${alt.join(' ')}`,
      );
      // not colour alone: the alternative's box is dashed, the path's is solid
      const cssOf = (ref: string): CSSStyleDeclaration => doc.defaultView!.getComputedStyle(q(`#viewport [data-ref="${ref}"] .dev-box`) as Element);
      check('the path is marked by line style and width, not by colour alone: solid and thick; the alternative dashed', cssOf('device:hq-core1').strokeDasharray === 'none' && parseFloat(cssOf('device:hq-core1').strokeWidth) >= 3.5 && cssOf('device:hq-core2').strokeDasharray !== 'none', `${cssOf('device:hq-core2').strokeDasharray}`);
      // the alternative in its own section
      check('the alternative’s hops are in their section (through hq-core2)', /hq-core2/.test(q(':is(#toolwin, [data-an-root]) [data-trace-path="trace-alt-1"]')!.textContent || '') && !/hq-core2/.test(Array.from(mainSec.querySelectorAll('tr.hop-row')).map((r) => r.textContent).join(' ')));
      // the logical view: the relations used
      click('[data-view-btn="logical"]');
      await tick();
      const lmain = traced('trace-main');
      check('logical view: the routing adjacencies and the tunnel stack used are marked', ['relation:ospf-muc', 'relation:gre-muc', 'relation:ipsec-muc', 'relation:ospf-hq-area0', 'device:hq-log'].every((r) => lmain.indexOf(r) >= 0), lmain.join(' '));
      // exports carry the path and say so
      for (const theme of ['light', 'dark']) {
        app.theme.set(theme as 'light' | 'dark');
        await tick();
        const svg = app.exportSvg();
        const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml');
        const note = parsed.querySelector('text.export-note');
        const marked = parsed.querySelectorAll('.trace-main').length;
        const cs = doc.defaultView!.getComputedStyle(q('#mode-banner') as Element);
        check(`${theme} theme: the export shows the traced path and a “Path trace” note; the banner is readable`, !!note && /^Path trace: muc-rtr:lan0 → hq-log/.test(note.textContent || '') && marked > 5 && cs.color !== cs.backgroundColor, `${marked}`);
      }
      // Copy as text gives the hop list (falls back to a file where the clipboard is refused)
      check('the trace as text: the hops, the equal-cost alternative, the return path, the approximation note', /Main path \(1 of 2 equal-cost paths\)[\s\S]*Equal-cost alternative 1[\s\S]*Return path[\s\S]*not a simulation/.test(traceText(app.currentTrace()!.trace, app.currentTrace()!.back)));
      check('tracing changes nothing in the model and adds no undo step', app.exportText() === yamlBefore && (q('#btn-undo') as HTMLButtonElement).disabled);
      // an edit traces again: the server's default gateway removed → the return path stops at it
      const md = app.mdoc as ModelDoc;
      md.remove(['devices', md.findEntity('device', 'hq-log')!.index, 'routes'], 'Remove routes');
      (app as unknown as { afterEdit(n?: string): void }).afterEdit();
      await tick();
      // an edit does not compute it again behind the user's back: the result is marked outdated; Refresh computes it on the model as it is now
      check('after an edit the result is marked outdated (the banner and the window say so), not computed again', /outdated: the model changed/.test(q('#trace-text')!.textContent || '') && !!q(':is(#toolwin, [data-an-root]) .an-outdated [data-an-refresh]') && /return path: Reachable within scope/.test(q('#trace-text')!.textContent || ''), q('#trace-text')!.textContent || '');
      check('the diagnosis says it is outdated and offers Refresh first; it is not recomputed', /Outdated: the model changed after this diagnosis/.test((q('#diag-flags') || { textContent: '' }).textContent || '') && (q('#diag-next [data-diag-act]') as HTMLElement | null)?.getAttribute('data-diag-act') === 'refresh', (q('#diag') || { textContent: 'no diagnosis' }).textContent || '');
      (q(':is(#toolwin, [data-an-root]) [data-an-refresh]') as HTMLElement).click();
      await tick();
      check('Refresh computes it again: without its default route the server has no way back', /return path: Blocked: 1 evaluated path stops at hq-log \(no route\)/.test(q('#trace-text')!.textContent || '') && !q(':is(#toolwin, [data-an-root]) .an-outdated'), q('#trace-text')!.textContent || '');
      app.undo();
      await tick();
      // Esc ends it; the form keeps what was typed
      (q('#canvas') as unknown as HTMLElement).focus();
      doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await tick();
      check('Esc in the diagram ends the trace first: nothing is marked, its banner row is gone; Analyze stays with the form and its values', (q('#mb-trace') as HTMLElement).hidden && traced('trace-main').length === 0 && !(q('#canvas') as unknown as Element).classList.contains('has-trace') && app.analyzeTask() === 'communication' && (q('#trace-from') as HTMLInputElement).value === 'muc-rtr:lan0');
      // the path stays marked only while Analyze is in front
      (q('#trace-go') as HTMLElement).click();
      await tick();
      const markedOpen = traced('trace-main').length > 0;
      (q('#ws-exit-banner') as HTMLElement).click();
      await tick();
      check('Exit Analyze removes the path from the diagram (a temporary overlay) and brings the editing panels back', markedOpen && traced('trace-main').length === 0 && !app.currentTrace() && app.workspace() === 'edit' && !!q('#outline-body'));
      check('Trace path… and Exit path trace are commands of the Analyze menu', !!q('#btn-trace[data-command="trace.open"]') && !!q('#btn-trace-exit[data-command="trace.exit"]') && (q('#btn-trace-exit') as HTMLButtonElement).disabled);
      app.select(null);
      (app.mdoc as ModelDoc).markSaved();
    }

    // ------------------------------------------------ routing services (protocols) in the Edit tab
    {
      app.loadExampleNamed('consistency-checks.yaml');
      await tick();
      const md = app.mdoc as ModelDoc;
      const yamlBefore = app.exportText();
      app.select('device:r3');
      click('[data-tab="edit"]');
      await tick();
      const sec = (): HTMLElement | null => q('#side-body [data-group="protocols"]');
      const chips = Array.from(doc.querySelectorAll('#side-body [data-group="protocols"] .svc-suggest button.chip')) as HTMLButtonElement[];
      check(
        'a device’s Protocols section: what its relations use but it does not enable is offered with one click (OSPF for ospf-13; its static route needs no protocol), with an accessible name',
        !!sec() && chips.length === 1 && chips[0].getAttribute('aria-label') === 'Enable OSPF on r3 (used by ospf-13)' && chips.every((c) => c.tagName === 'BUTTON' && c.tabIndex >= 0),
        chips.map((c) => c.getAttribute('aria-label')).join(' | '),
      );
      // the same in the Problems tab
      check('… and the Problems tab reports it (protocol-not-enabled); static routes need no protocol, so nothing asks to enable static routing', md.findings.some((f) => f.check === 'protocol-not-enabled' && /r3 is an endpoint of OSPF ospf-13/.test(f.message)) && !md.findings.some((f) => /static routing/i.test(f.message)));
      check(
        'Enable a protocol… offers no static routing (routes are configured in the Routes section)',
        Array.from(doc.querySelectorAll('#side-body select[data-t="enable-service"] option')).every((o) => (o as HTMLOptionElement).value !== 'static' && !/static/i.test(o.textContent || '')),
      );
      chips[0].focus();
      chips[0].click();
      await tick();
      const err = (): string => Array.from(doc.querySelectorAll('#side-body [data-group="protocols"] .field-err, #side-body .issue-list li.error')).map((e) => e.textContent || '').join(' | ');
      check(
        'Enable OSPF: one undo step; OSPF’s mandatory router ID is an error in the Edit tab and the Problems tab until it is filled in; the router ID field appears',
        /\n {6}ospf: \{\}\n/.test(app.exportText()) && md.canUndo() === 'Enable OSPF' && /OSPF needs a router ID/.test(err()) && md.errors.some((e) => /OSPF needs a router ID/.test(e.message)) && !!q(`#side-body [data-p='["devices",2,"router_id"]']`),
        err(),
      );
      await setField(`#side-body [data-p='["devices",2,"router_id"]']`, '10.255.0.3');
      check('the router ID filled in: the error is gone', !md.errors.length && /router_id: 10\.255\.0\.3/.test(app.exportText()) && !/OSPF needs a router ID/.test(err()), err());
      // enabling from the keyboard: the "Enable a protocol" choice
      const pick = q('#side-body select[data-t="enable-service"]') as HTMLSelectElement;
      check('“Enable a protocol” is a labelled choice of the protocols not enabled yet', !!pick && pick.getAttribute('aria-label') === 'Enable a protocol on r3' && Array.from(pick.options).some((o) => o.value === 'isis') && !Array.from(pick.options).some((o) => o.value === 'ospf' || o.value === 'bgp'));
      pick.focus();
      pick.value = 'isis';
      pick.dispatchEvent(new Event('change', { bubbles: true }));
      await tick();
      check('IS-IS enabled: its NET is required (an error at its field); its level offers level-2', md.errors.some((e) => /IS-IS needs net \(system ID\) \(net\)|IS-IS needs/.test(e.message)) && !!q(`#side-body [data-svc="isis"] [data-p='["devices",2,"protocols","isis","net"]']`) && !!q(`#side-body [data-svc="isis"] select[data-p='["devices",2,"protocols","isis","level"]']`));
      md.undo();
      md.undo();
      md.undo();
      (app as unknown as { afterEdit(n?: string): void }).afterEdit();
      await tick();
      check('three undo steps: the file is as it was', app.exportText() === yamlBefore);
      // disabling a protocol that has values asks first and lists them; one undo step
      app.select('device:r1');
      click('[data-tab="edit"]');
      await tick();
      const dis = q('#side-body [data-act="disable-service"][data-svc="vrrp"]') as HTMLElement;
      check('each enabled protocol has a Disable button with an accessible name', !!dis && dis.getAttribute('aria-label') === 'Disable VRRP on r1');
      dis.click();
      await tick(10);
      const dlg = q('#modal[open]');
      const listed = dlg ? Array.from(dlg.querySelectorAll('.removal-list li')).map((l) => l.textContent || '') : [];
      check('disabling VRRP asks first and lists what goes with it (its group on e0)', !!dlg && /Disable VRRP on r1\?/.test(dlg.textContent || '') && listed.join() === 'e0: {group: 12, virtual_ip: 10.9.9.9, priority: 200}', listed.join(' | '));
      await answerDialog('disable');
      check('… confirmed: removed in one undo step, nothing kept hidden', !/group: 12/.test(app.exportText()) && md.canUndo() === 'Disable VRRP');
      md.undo();
      (app as unknown as { afterEdit(n?: string): void }).afterEdit();
      await tick();
      check('… and undo brings it back', app.exportText() === yamlBefore);
      // both themes: the suggestion chips and the cards are drawn in the theme's colours
      app.select('device:r3');
      click('[data-tab="edit"]');
      await tick();
      for (const theme of ['light', 'dark']) {
        app.theme.set(theme as 'light' | 'dark');
        await tick();
        const c = q('#side-body button.chip') as HTMLElement;
        // the colours as #rrggbb; the background as seen: the element's and its ancestors' layered
        const rgba = (s: string): number[] | null => {
          const m = /rgba?\(([^)]+)\)/.exec(s);
          if (!m) return null;
          const v = m[1].split(',').map((x) => parseFloat(x));
          return [v[0], v[1], v[2], v.length > 3 ? v[3] : 1];
        };
        const toHex = (v: number[]): string => '#' + v.slice(0, 3).map((x) => Math.round(x).toString(16).padStart(2, '0')).join('');
        const layers: number[][] = [];
        for (let e: HTMLElement | null = c; e; e = e.parentElement) {
          const b = rgba(doc.defaultView!.getComputedStyle(e).backgroundColor);
          if (b && b[3] > 0) layers.push(b);
          if (b && b[3] >= 1) break;
        }
        let seen = [255, 255, 255];
        for (const l of layers.reverse()) seen = seen.map((v, i) => l[i] * l[3] + v * (1 - l[3]));
        const fg = toHex(rgba(doc.defaultView!.getComputedStyle(c).color) || [0, 0, 0]);
        const bg = toHex(seen);
        check(`${theme} theme: the suggestion chips are readable (AA)`, contrast(fg, bg) >= 4.5, `${fg} on ${bg}: ${contrast(fg, bg).toFixed(2)}`);
      }
      // the palette offers it too
      app.select('device:r3');
      check('the command palette has “Enable a protocol on the selected device…”', !!app.command('protocol.enable') && app.command('protocol.enable')!.state(app).enabled);
      app.runCommand('protocol.enable');
      await tick();
      check('… which opens the Edit tab at the protocol choice', doc.activeElement === q('#side-body select[data-t="enable-service"]'));
      app.select(null);
      md.markSaved();
    }

    // ------------------------------------------------ VLANs on ports (the VLAN example)
    {
      app.loadExampleNamed('vlan-ports.yaml');
      await tick();
      const md = app.mdoc as ModelDoc;
      const yamlBefore = app.exportText();
      const afterEdit = async (): Promise<void> => {
        (app as unknown as { afterEdit(n?: string): void }).afterEdit();
        await tick();
      };
      check(
        'the VLAN example: valid, and its deliberate mistakes are the findings (acc3’s native VLAN, and VLAN 30 that acc1 does not allow)',
        md.valid && !md.warnings.length && md.findings.map((f) => f.check).sort().join() === 'vlan-native-mismatch,vlan-trunk-mismatch',
        md.findings.map((f) => f.message).join(' | '),
      );
      click('[data-view-btn="physical"]');
      app.select('iface:acc1:Gi1/0/48');
      click('[data-tab="edit"]');
      await tick();
      const combo = (port: string): HTMLInputElement | null => q(`#side-body input[data-t="vlan-combo"][aria-label="Add VLANs to ${port}"]`) as HTMLInputElement | null;
      const chipsOf = (port: string): string[] => Array.from(doc.querySelectorAll(`#side-body [aria-label="VLANs of ${port}"] [role="listitem"]`)).map((c) => c.getAttribute('data-vlan') || '');
      const badgeOf = (port: string): string => {
        const c = combo(port);
        const f = c ? (c.closest('.field') as HTMLElement) : null;
        const b = f ? f.querySelector('.mode-badge') : null;
        return b ? b.textContent || '' : '';
      };
      const natOf = (port: string): HTMLSelectElement | null => q(`#side-body select[data-t="vlan-native"][aria-label="Native VLAN of ${port}"]`) as HTMLSelectElement | null;
      check(
        'a trunk’s card: its VLANs as chips (each removable, named), the mode badge in words (Trunk · 10, 20, 99 (native 99)), and a Native VLAN picker',
        chipsOf('Gi1/0/48').join() === '10,20,99' && badgeOf('Gi1/0/48') === 'Trunk · 10, 20, 99 (native 99)' &&
          !!q('#side-body button[data-act="vlan-remove"][aria-label="Remove VLAN 20 from Gi1/0/48"]') && !!natOf('Gi1/0/48') && natOf('Gi1/0/48')!.value === '99',
        chipsOf('Gi1/0/48').join() + ' / ' + badgeOf('Gi1/0/48'),
      );
      // an access port: the combobox from the keyboard
      app.select('iface:acc1:Gi1/0/1');
      await tick();
      const c1 = combo('Gi1/0/1') as HTMLInputElement;
      const listOf = (c: HTMLInputElement): HTMLElement | null => doc.getElementById(c.getAttribute('aria-controls') || '');
      check(
        'an access port: “Access · VLAN 10”; the VLAN field is an ARIA combobox (role, aria-autocomplete, aria-expanded, a listbox), closed at first, its help linked',
        badgeOf('Gi1/0/1') === 'Access · VLAN 10' && !!c1 && c1.getAttribute('role') === 'combobox' && c1.getAttribute('aria-autocomplete') === 'list' && c1.getAttribute('aria-expanded') === 'false' &&
          !!listOf(c1) && listOf(c1)!.getAttribute('role') === 'listbox' && listOf(c1)!.hidden && !!doc.getElementById(c1.getAttribute('aria-describedby') || ''),
        badgeOf('Gi1/0/1'),
      );
      c1.focus();
      c1.value = '2';
      c1.dispatchEvent(new Event('input', { bubbles: true }));
      await tick();
      const opts = Array.from(listOf(c1)!.querySelectorAll('[role="option"]')).map((o) => (o.textContent || '').replace(/\s+/g, ' ').trim());
      check('typing opens the model’s VLANs with their names (not the ones it has)', c1.getAttribute('aria-expanded') === 'true' && opts.length === 1 && opts[0] === 'VLAN 20 staff', opts.join(' | '));
      c1.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
      await tick();
      const act = doc.getElementById(c1.getAttribute('aria-activedescendant') || '');
      check('↓ moves to an option (aria-activedescendant, aria-selected)', !!act && act.getAttribute('aria-selected') === 'true' && act.getAttribute('data-value') === '20');
      c1.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      await tick();
      check(
        'Enter adds it: the port is a trunk of 10, 20 (one undo step), the badge says so, and a Native VLAN picker appears',
        /\{id: Gi1\/0\/1, vlans: \[10, 20\]\}/.test(app.exportText()) && md.canUndo() === 'Set VLANs' && badgeOf('Gi1/0/1') === 'Trunk · 10, 20' && !!natOf('Gi1/0/1'),
        badgeOf('Gi1/0/1'),
      );
      // a range typed, then a comma: added; Backspace in the empty field removes the last one
      const c2 = combo('Gi1/0/1') as HTMLInputElement;
      c2.focus();
      c2.value = '30-31,';
      c2.dispatchEvent(new Event('input', { bubbles: true }));
      await tick();
      check('a range typed with a comma is added as a range', /\{id: Gi1\/0\/1, vlans: \[10, 20, 30-31\]\}/.test(app.exportText()) && chipsOf('Gi1/0/1').join() === '10,20,30-31', chipsOf('Gi1/0/1').join());
      const c3 = combo('Gi1/0/1') as HTMLInputElement;
      c3.focus();
      c3.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }));
      await tick();
      check('Backspace in the empty field removes the last VLAN', chipsOf('Gi1/0/1').join() === '10,20', chipsOf('Gi1/0/1').join());
      // the native VLAN
      const nat = natOf('Gi1/0/1') as HTMLSelectElement;
      nat.value = '10';
      nat.dispatchEvent(new Event('change', { bubbles: true }));
      await tick();
      check('the Native VLAN picker writes it (one undo step); the badge names it', /\{id: Gi1\/0\/1, vlans: \[10, 20\], native: 10\}/.test(app.exportText()) && md.canUndo() === 'Set native VLAN' && badgeOf('Gi1/0/1') === 'Trunk · 10, 20 (native 10)', badgeOf('Gi1/0/1'));
      md.undo();
      md.undo();
      md.undo();
      md.undo();
      await afterEdit();
      check('… undone step by step: the file as it was', app.exportText() === yamlBefore);
      // the mandatory VLANs: removing the last one is an error at the field and in Problems, which leads back to it
      app.select('iface:acc1:Gi1/0/1');
      await tick();
      click('#side-body button[data-act="vlan-remove"][aria-label="Remove VLAN 10 from Gi1/0/1"]');
      await tick();
      const fieldOf = (port: string): HTMLElement | null => {
        const c = combo(port);
        return c ? (c.closest('.field') as HTMLElement) : null;
      };
      const fieldErr = (): string => {
        const f = fieldOf('Gi1/0/1');
        return f ? Array.from(f.querySelectorAll('.field-err')).map((e) => e.textContent || '').join(' ') : '';
      };
      check(
        'a switch port without VLANs: an error at its field (marked “*”, the badge says “No VLANs”, not in colour alone) and in the Problems tab',
        /"Gi1\/0\/1" of switch "acc1" needs its VLANs/.test(fieldErr()) && md.errors.some((e) => e.path === 'devices.acc1.interfaces[0].vlans') && !!fieldOf('Gi1/0/1') && /VLANs \*/.test(fieldOf('Gi1/0/1')!.textContent || '') && badgeOf('Gi1/0/1') === 'No VLANs',
        fieldErr() + ' / ' + badgeOf('Gi1/0/1'),
      );
      app.select(null);
      click('[data-tab="problems"]');
      await tick();
      const item = Array.from(doc.querySelectorAll('#side-body [data-problems="format"] .issue')).find((x) => /needs its VLANs/.test(x.textContent || '')) as HTMLElement | undefined;
      if (item) item.click();
      await tick();
      check('clicking the problem opens the port in the Edit tab with the focus in its VLAN field', !!item && app.session!.state.selected === 'iface:acc1:Gi1/0/1' && doc.activeElement === combo('Gi1/0/1'), doc.activeElement ? `${doc.activeElement.tagName} ${doc.activeElement.getAttribute('data-t') || ''} ${doc.activeElement.getAttribute('aria-label') || ''}` : 'nothing focused');
      // suggestions: "Same as Gi1/0/…" and "VLANs of the connected port"
      const sugg = (): HTMLButtonElement[] => Array.from(doc.querySelectorAll('#side-body [aria-label="Suggestions for the VLANs of Gi1/0/1"] button[data-act="vlan-copy"]')) as HTMLButtonElement[];
      check('suggestions: the same VLANs as a neighbouring port, in a labelled group of buttons', sugg().map((b) => b.textContent).indexOf('Same as Gi1/0/2') >= 0, sugg().map((b) => b.textContent).join(' | '));
      const same = sugg().find((b) => b.textContent === 'Same as Gi1/0/2');
      if (same) same.click();
      await tick();
      check('… one click fills it in: the error is gone', /\{id: Gi1\/0\/1, vlans: 10\}/.test(app.exportText()) && md.valid && !fieldErr(), fieldErr());
      md.undo();
      md.undo();
      await afterEdit();
      check('… undone: the file as it was', app.exportText() === yamlBefore);
      // the connected port's VLANs
      app.select('iface:acc3:Gi0/1');
      click('[data-tab="edit"]');
      await tick();
      const conn = (Array.from(doc.querySelectorAll('#side-body button[data-act="vlan-copy"]')) as HTMLButtonElement[]).find((b) => b.textContent === 'VLANs of the connected port');
      check('“VLANs of the connected port” offers the far end’s VLANs (acc1:Gi1/0/47), with what they are', !!conn && /acc1:Gi1\/0\/47: Trunk · 10, 20 \(native 10\)/.test(conn.title), conn ? conn.title : '');
      if (conn) conn.click();
      await tick();
      check('… a click makes the two ends agree: the mismatch findings go', /\{id: Gi0\/1, vlans: \[10, 20\], native: 10, description: uplink to acc1\}/.test(app.exportText()) && !md.findings.some((f) => /^vlan-/.test(f.check || '')), md.findings.map((f) => f.check).join());
      md.undo();
      await afterEdit();
      // a Layer 3 switch's routed port
      app.select('iface:core1:Te1/3');
      await tick();
      const routed = q(`#side-body input[data-act="port-routed"][data-p='["devices",0,"interfaces",3]']`) as HTMLInputElement | null;
      check('a routed port of a Layer 3 switch: “Routed”, a labelled checkbox, and no VLANs to enter', !!routed && routed.checked && !!combo('Te1/3') && combo('Te1/3')!.disabled && badgeOf('Te1/3') === 'Routed' && !!routed.closest('label'), badgeOf('Te1/3'));
      // Assign VLANs to ports…: a range, one undo step
      app.select('device:acc1');
      await tick();
      click('#side-body button[data-act="assign-vlans"]');
      await tick(10);
      const dlg = q('#modal[open]');
      const typeIn = (id: string, v: string): void => {
        const i = q('#' + id) as HTMLInputElement | null;
        if (!i) return;
        i.value = v;
        i.dispatchEvent(new Event('input', { bubbles: true }));
      };
      typeIn('assign-from', 'Gi1/0/5');
      typeIn('assign-to', 'Gi1/0/14');
      typeIn('assign-vlans', '30');
      await tick();
      const prev = (q('#assign-preview') || { textContent: '' }).textContent || '';
      check('Assign VLANs to ports…: a dialog taking a port range; the preview says what changes', !!dlg && /Assign VLANs to ports of acc1/.test(dlg.textContent || '') && /10 ports become access ports in VLAN 30:\s*Gi1\/0\/5–14/.test(prev), prev);
      typeIn('assign-to', 'Gi1/0/99');
      await tick();
      const bad = (q('#assign-preview') || { textContent: '' }).textContent || '';
      const assignBtn = q('#modal[open] [data-value="assign"]') as HTMLButtonElement | null;
      check('… a port the device doesn’t have: the dialog says so and Assign is unavailable', /Not a port of this device: Gi1\/0\/21/.test(bad) && !!assignBtn && assignBtn.disabled, bad);
      typeIn('assign-to', 'Gi1/0/14');
      await tick();
      await answerDialog('assign');
      const ex = app.exportText();
      check(
        '… applied in one undo step: Gi1/0/5–14 are in VLAN 30',
        ['5', '6', '9', '10', '11', '14'].every((n) => new RegExp(`\\{id: Gi1/0/${n}, vlans: 30\\}`).test(ex)) && /\{id: Gi1\/0\/4, vlans: 10\}/.test(ex) && /\{id: Gi1\/0\/15, vlans: 20\}/.test(ex) && md.canUndo() === 'Assign VLANs to 10 ports',
        md.canUndo() || '',
      );
      md.undo();
      await afterEdit();
      check('… one undo: the file as it was', app.exportText() === yamlBefore);
      // a VLAN interface: its bridge ports, read-only, grouped by mode, each a link
      app.select('iface:core1:Vlan10');
      await tick();
      const bp = q('#side-body [data-derived="bridge-ports"]');
      const bpText = bp ? (bp.textContent || '').replace(/\s+/g, ' ') : '';
      check(
        'a VLAN interface shows its bridge ports, read-only and grouped by mode: Trunk: Gi1/0/1, Po1 (no member list to edit)',
        !!bp && /Bridge ports \(VLAN 10\)/.test(bpText) && /Trunk: Gi1\/0\/1, Po1/.test(bpText) && !bp.querySelector('input, select') && !!bp.closest('details') && !bp.closest('details')!.querySelector('[data-t="member-append"]'),
        bpText,
      );
      const link = bp ? (bp.querySelector('button[data-goto="iface:core1:Po1"]') as HTMLElement | null) : null;
      // highlighting both ways: the VLAN interface lights its bridge ports and their cables (Po1's members too)
      const hl = (ref: string): boolean => Array.from(doc.querySelectorAll(`#viewport [data-ref="${ref}"]`)).some((e) => e.classList.contains('hl'));
      check('selecting the VLAN interface highlights its bridge ports and their cables, an aggregate’s members too', hl('iface:core1:Gi1/0/1') && hl('iface:core1:Te1/1') && hl('link:up-acc1') && hl('link:lag-2') && !hl('link:routed-up'));
      if (link) link.click();
      await tick();
      const rel = relatedRefs(app.session!.model, 'iface:core1:Po1');
      check('… a bridge port is a link to it; the port highlights its VLAN interfaces', app.session!.state.selected === 'iface:core1:Po1' && rel.has('iface:core1:Vlan10') && rel.has('iface:core1:Vlan99'));
      // the device's port list and the Objects list carry the modes
      app.select('device:acc1');
      click('[data-tab="details"]');
      await tick();
      const row = (port: string): string => {
        const r = q(`#side-body tr[data-iface="${port}"] .mode-badge`);
        return r ? r.textContent || '' : '';
      };
      check('the port list of a device shows each port’s mode in words', row('Gi1/0/1') === 'Access · VLAN 10' && row('Gi1/0/48') === 'Trunk · 10, 20, 99 (native 99)', row('Gi1/0/1') + ' / ' + row('Gi1/0/48'));
      const olVlan = (id: string): HTMLElement | null => q(`#outline-body .ol-item[data-ref="link:${id}"] .ol-vlan`);
      const olText = (id: string): string => (olVlan(id) || { textContent: '' }).textContent || '';
      check(
        'the Objects list shows what each cable’s ports carry, once when they agree, both and ⚠ when they don’t (spelled out for screen readers)',
        olText('up-acc1').indexOf('T 10,20,99 · N 99') === 0 && /⚠/.test(olText('wrong-native')) && !!olVlan('wrong-native') && olVlan('wrong-native')!.classList.contains('mismatch') &&
          /they disagree/.test((olVlan('wrong-native')!.querySelector('.sr-only') || { textContent: '' }).textContent || '') && !olVlan('routed-up'),
        olText('up-acc1') + ' | ' + olText('wrong-native'),
      );
      // the diagram: the ports' tags, a trunk's look, the legend
      const tags = Array.from(doc.querySelectorAll('#viewport .port-tag')).map((t) => (t.textContent || '').trim());
      check('the diagram labels each port with its VLANs (A 10, T 10,20,99 · N 99) and draws trunks with a heavier frame', tags.indexOf('A 10') >= 0 && tags.indexOf('T 10,20,99 · N 99') >= 0 && count('.port.trunk') > 0 && count('.cable.net-mismatch') === 1, tags.slice(0, 8).join(' | '));
      const legendItems = legendOf(app.session!.model, 'physical').sections.reduce((all: string[], x) => all.concat(x.items.concat(x.more || []).map((i) => i.label)), []);
      check('the legend explains the port tags and the trunk look', legendItems.some((l) => /^Port VLANs: A 10 access port/.test(l)) && legendItems.some((l) => /trunk port \(several VLANs, thick frame\)/.test(l)), legendItems.filter((l) => /VLAN|trunk/i.test(l)).join(' | '));
      // the logical view: one row per VLAN interface
      click('[data-view-btn="logical"]');
      await tick();
      const rows = Array.from(doc.querySelectorAll('#viewport g.if-entry')).map((e) => e.getAttribute('data-ref') || '');
      check('the logical view has one row per VLAN interface', ['iface:core1:Vlan10', 'iface:core1:Vlan20', 'iface:core1:Vlan99', 'iface:acc1:Vlan99', 'iface:rtr1:bvi30'].every((r) => rows.filter((x) => x === r).length === 1), rows.filter((r) => /Vlan|bvi/.test(r)).join(' | '));
      click('[data-view-btn="physical"]');
      await tick();
      // both themes: the badges and the Objects list tags are readable; the example draws cleanly
      app.select('iface:acc1:Gi1/0/48');
      click('[data-tab="edit"]');
      await tick();
      const rgbaOf = (x: string): number[] | null => {
        const m = /rgba?\(([^)]+)\)/.exec(x);
        if (!m) return null;
        const v = m[1].split(',').map((y) => parseFloat(y));
        return [v[0], v[1], v[2], v.length > 3 ? v[3] : 1];
      };
      const hexOf = (v: number[]): string => '#' + v.slice(0, 3).map((x) => Math.round(x).toString(16).padStart(2, '0')).join('');
      const shownBg = (el: HTMLElement): string => {
        const layers: number[][] = [];
        for (let e: HTMLElement | null = el; e; e = e.parentElement) {
          const b = rgbaOf(doc.defaultView!.getComputedStyle(e).backgroundColor);
          if (b && b[3] > 0) layers.push(b);
          if (b && b[3] >= 1) break;
        }
        let seen = [255, 255, 255];
        for (const l of layers.reverse()) seen = seen.map((v, i) => l[i] * l[3] + v * (1 - l[3]));
        return hexOf(seen);
      };
      for (const theme of ['light', 'dark']) {
        app.theme.set(theme as 'light' | 'dark');
        await tick();
        const els = [q('#side-body .mode-badge'), q('#outline-body .ol-vlan:not(.mismatch)'), q('#outline-body .ol-vlan.mismatch')].filter((x): x is HTMLElement => !!x);
        const ratios = els.map((el) => contrast(hexOf(rgbaOf(doc.defaultView!.getComputedStyle(el).color) || [0, 0, 0]), shownBg(el)));
        check(`${theme} theme: the mode badge and the Objects list’s VLAN tags are readable (AA)`, els.length === 3 && ratios.every((r) => r >= 4.5), ratios.map((r) => r.toFixed(2)).join(', '));
        check(`${theme} theme: the VLAN example draws without overlaps or clipped text`, drawnProblems().length === 0, drawnProblems().slice(0, 3).join(' | '));
      }
      // Find: by VLAN
      const hits = searchHits(app.session!.model, 'vlan 30');
      check('Find by VLAN: “vlan 30” finds the ports and cables of VLAN 30', hits.indexOf('iface:acc3:Gi0/3') >= 0 && hits.indexOf('iface:rtr1:ge-0/0/1') >= 0 && hits.indexOf('link:l-lab1') >= 0, hits.join(' | '));
      app.select(null);
      md.markSaved();
    }

    // ------------------------------------------------ virtualization (the virtualization example)
    {
      app.loadExampleNamed('virtualization.yaml');
      await tick();
      const md = app.mdoc as ModelDoc;
      const yamlBefore = app.exportText();
      const afterEdit = async (): Promise<void> => {
        (app as unknown as { afterEdit(n?: string): void }).afterEdit();
        await tick();
      };
      check(
        'the virtualization example: valid; its one finding is the VM that HA can’t restart (passthrough)',
        md.valid && !md.warnings.length && md.findings.map((f) => f.check).join() === 'ha-restart-portgroup',
        md.findings.map((f) => f.message).join(' | '),
      );
      click('[data-view-btn="physical"]');
      await tick();
      const boxOf = (ref: string): DOMRect | null => {
        const r = q(`#viewport [data-ref="${ref}"] .dev-box`);
        return r ? r.getBoundingClientRect() : null;
      };
      const within = (a: DOMRect | null, b: DOMRect | null): boolean => !!a && !!b && a.left >= b.left - 0.5 && a.right <= b.right + 0.5 && a.top >= b.top - 0.5 && a.bottom <= b.bottom + 0.5;
      check(
        'the physical view draws each guest inside its host (a container in a VM inside the VM), with the virtual switches as bars and their port groups',
        within(boxOf('device:web1'), boxOf('device:hv1')) && within(boxOf('device:app1'), boxOf('device:hv2')) && within(boxOf('device:metrics'), boxOf('device:k8s1')) && within(boxOf('device:web'), boxOf('device:ctr1')) &&
          !!q('#viewport g.vbar[data-ref="vswitch:hv1:vSwitch0"]') && !!q('#viewport g.pg-pill[data-ref="portgroup:hv1:Servers"]') && !!q('#viewport g.vbar[data-ref="cnet:ctr1:lan"]'),
      );
      check(
        '… with the wires: a vNIC to its port group, an uplink from the host’s port, the passthrough port to its VM',
        !!q('#viewport path.vwire[data-ref="iface:web1:eth0"][data-to="portgroup:hv1:Servers"]') && !!q('#viewport path.vwire-uplink[data-ref="iface:hv1:vmnic0"]') && !!q('#viewport path.vwire-passthrough[data-ref="iface:hv1:vmnic2"][data-to="iface:db1:eth0"]'),
      );
      // the Services card of a hypervisor: the checkbox on, its configuration, its guests with + VM
      app.select('device:hv1');
      click('[data-tab="edit"]');
      await tick();
      const svcBox = (id: string): HTMLInputElement | null => q(`#side-body input[data-act="netsvc"][data-svc="${id}"]`) as HTMLInputElement | null;
      check(
        'a server’s Services card: Hypervisor ticked with its collapsible configuration, Container engine offered; its guests listed with + VM',
        !!svcBox('hypervisor') && svcBox('hypervisor')!.checked && !!svcBox('container_engine') && !svcBox('container_engine')!.checked && !!q('#side-body details[data-svc-card="hypervisor"]') &&
          !!q('#side-body button[data-act="add-guest"][data-type="vm"][aria-label="Add a VM that runs on hv1"]') && /web1/.test((q('#side-body [data-derived="guests-vm"]') || { textContent: '' }).textContent || ''),
      );
      // + VM: a new VM on hv1, one undo step
      click('#side-body button[data-act="add-guest"][data-type="vm"]');
      await tick();
      const added = app.session!.state.selected || '';
      const newId = added.slice(7);
      check(
        '+ VM adds a VM that runs on hv1 (selected, in one undo step)',
        /^device:/.test(added) && !!md.result.model && (md.result.model.index.devices.get(newId) || { host: '' }).host === 'hv1' && md.canUndo() === 'Add VM',
        `${added} / ${md.canUndo()}`,
      );
      // a guest's Host is its first field: a picker offering only the hosts that can run it
      const hostSel = q('#side-body select[data-p$=\',"host"]\']') as HTMLSelectElement | null;
      const offered = hostSel ? Array.from(hostSel.options).map((o) => o.value).filter((v) => v) : [];
      const firstField = q('#side-body .field select, #side-body .field input');
      check(
        'a VM’s first field is Host: a labelled picker offering the servers with the Hypervisor service only',
        !!hostSel && hostSel.getAttribute('aria-label') === `Host of ${newId}` && offered.join() === 'hv1,hv2' && firstField === hostSel,
        offered.join(),
      );
      md.undo();
      await afterEdit();
      check('… undone: the file as it was', app.exportText() === yamlBefore);
      // disabling the Hypervisor asks first and names the guests
      app.select('device:hv2');
      await tick();
      const hvBox = svcBox('hypervisor') as HTMLInputElement;
      hvBox.click();
      await tick(10);
      const dlg = q('#modal[open]');
      const dtext = dlg ? (dlg.textContent || '').replace(/\s+/g, ' ') : '';
      check('unticking Hypervisor on a host with guests asks first and lists them', !!dlg && /Disable the Hypervisor of “hv2”\?/.test(dtext) && /app1 \(VM\)/.test(dtext) && /vr1 \(VM\)/.test(dtext) && /lab1 \(VM\)/.test(dtext), dtext.slice(0, 200));
      await answerDialog('cancel');
      await tick();
      check('… Cancel keeps it', app.exportText() === yamlBefore && !!svcBox('hypervisor') && svcBox('hypervisor')!.checked);
      // the logical view: a guest names its host; the NAT bridge is a network behind its host
      click('[data-view-btn="logical"]');
      await tick();
      const subOf = (id: string): string => Array.from(doc.querySelectorAll(`#viewport .node[data-ref="device:${id}"] .dev-sub`)).map((t) => t.textContent || '').join(' ');
      check('the logical view: a guest’s box names its host (runs on esx-01); the Docker bridge is a network of its own, marked NAT', /runs on esx-01/.test(subOf('web1')) && !!q('#viewport .node.network.cnet-net[data-ref="network:ctr1/bridge"]') && /NAT/.test((q('#viewport .node[data-ref="network:ctr1/bridge"]') || { textContent: '' }).textContent || ''), subOf('web1'));
      click('[data-view-btn="physical"]');
      await tick();
      // the Device types filter: servers by their service
      const subs = app.typeEntries().find((e) => e.type === 'server');
      check('the Device types filter lists VMs and containers, and the servers by service (Hypervisor, Container host)', !!subs && subs.subs.map((x) => x.label).join() === 'Hypervisor,Container host' && app.typeEntries().some((e) => e.type === 'vm') && app.typeEntries().some((e) => e.type === 'container'), subs ? subs.subs.map((x) => x.label).join() : '');
      app.setTypeVisible(['server:hypervisor'], false);
      await tick();
      const hint = (q('#filter-hint-text') || { textContent: '' }).textContent || '';
      check('… hypervisors off: their guests leave the physical view too, and the hint says why', !q('#viewport [data-ref="device:web1"] .dev-box') && /guests are not shown: their hosts are hidden/.test(hint), hint);
      app.setTypeVisible(['server:hypervisor'], true);
      await tick();
      // the legend
      const legendItems = legendOf(app.session!.model, 'physical').sections.filter((x) => x.title === 'Virtualization').reduce((all: string[], x) => all.concat(x.items.map((i) => i.label)), []);
      check('the legend explains virtual switches, container networks, guests and wires', legendItems.length >= 5, legendItems.join(' | '));
      // both themes: the bars’ and port groups’ text readable, the example drawn cleanly
      const rgbaOfV = (x: string): number[] | null => {
        const m = /rgba?\(([^)]+)\)/.exec(x);
        if (!m) return null;
        const v = m[1].split(',').map((y) => parseFloat(y));
        return [v[0], v[1], v[2], v.length > 3 ? v[3] : 1];
      };
      const hexOfV = (v: number[]): string => '#' + v.slice(0, 3).map((x) => Math.round(x).toString(16).padStart(2, '0')).join('');
      const paint = (el: Element, prop: 'fill' | 'stroke'): number[] => {
        const cs = doc.defaultView!.getComputedStyle(el);
        const c = rgbaOfV(prop === 'fill' ? cs.fill : cs.stroke) || [0, 0, 0, 0];
        const op = parseFloat(prop === 'fill' ? cs.fillOpacity : cs.strokeOpacity);
        return [c[0], c[1], c[2], c[3] * (isNaN(op) ? 1 : op)];
      };
      const canvasBg = (): number[] => {
        for (let e: HTMLElement | null = q('#viewport') as HTMLElement | null; e; e = e.parentElement) {
          const b = rgbaOfV(doc.defaultView!.getComputedStyle(e).backgroundColor);
          if (b && b[3] >= 1) return b;
        }
        return [255, 255, 255, 1];
      };
      const over = (layers: number[][]): number[] => layers.reduce((acc, l) => acc.map((v, i) => l[i] * l[3] + v * (1 - l[3])), canvasBg().slice(0, 3));
      for (const theme of ['light', 'dark']) {
        app.theme.set(theme as 'light' | 'dark');
        await tick();
        const host = q('#viewport [data-ref="device:hv1"] .dev-box') as Element;
        const bar = q('#viewport g.vbar[data-ref="vswitch:hv1:vSwitch0"] .vbar-box') as Element;
        const pill = q('#viewport g.pg-pill[data-ref="portgroup:hv1:Servers"] .pg-box') as Element;
        const barBg = hexOfV(over([paint(host, 'fill'), paint(bar, 'fill')]));
        const pillBg = hexOfV(over([paint(host, 'fill'), paint(bar, 'fill'), paint(pill, 'fill')]));
        const ratios = [
          contrast(hexOfV(paint(q('#viewport g.vbar[data-ref="vswitch:hv1:vSwitch0"] .vbar-title') as Element, 'fill')), barBg),
          contrast(hexOfV(paint(q('#viewport g.pg-pill[data-ref="portgroup:hv1:Servers"] .pg-name') as Element, 'fill')), pillBg),
          contrast(hexOfV(paint(q('#viewport g.pg-pill[data-ref="portgroup:hv1:Servers"] .pg-sub') as Element, 'fill')), pillBg),
        ];
        // the wires and the bars' outlines: graphics, 3:1 (WCAG 1.4.11)
        const lines = [contrast(hexOfV(paint(q('#viewport path.vwire') as Element, 'stroke')), hexOfV(over([paint(host, 'fill')]))), contrast(hexOfV(paint(bar, 'stroke')), hexOfV(over([paint(host, 'fill')])))];
        check(`${theme} theme: the virtual switches’ and port groups’ text is readable (AA), the wires and bars stand out (3:1)`, ratios.every((r) => r >= 4.5) && lines.every((r) => r >= 3), ratios.concat(lines).map((r) => r.toFixed(2)).join(', '));
        check(`${theme} theme: the virtualization example draws without overlaps or clipped text (physical view)`, drawnProblems().length === 0, drawnProblems().slice(0, 3).join(' | '));
        click('[data-view-btn="logical"]');
        await tick();
        check(`${theme} theme: … and the logical view`, drawnProblems().length === 0, drawnProblems().slice(0, 3).join(' | '));
        click('[data-view-btn="physical"]');
        await tick();
      }
      // Find: guests by their host and port group
      const hits = searchHits(app.session!.model, 'on hv1');
      check('Find: “on hv1” finds the guests that run on it', ['device:web1', 'device:db1', 'device:k8s1'].every((r) => hits.indexOf(r) >= 0), hits.join(' | '));
      app.select(null);
      md.markSaved();
    }

    // ------------------------------------------------ input helpers in the Edit tab
    {
      app.loadExampleNamed('addressing.yaml');
      await tick();
      const md = app.mdoc as ModelDoc;
      const yamlBefore = app.exportText();
      app.select('iface:core:ge-0/0/9');
      click('[data-tab="edit"]');
      await tick();
      const card = (): HTMLElement | null => q('#side-body details[open][data-card*="ge-0/0/9"]') || q('#side-body details[open]');
      const chip = (label: string): HTMLButtonElement | null => (Array.from(doc.querySelectorAll('#side-body .helpers button')) as HTMLButtonElement[]).find((b) => b.getAttribute('aria-label') === label) || null;
      const mtu = chip('Set the MTU of core ge-0/0/9 to 1500');
      check(
        'MTU helpers sit right under the field: 1500 and 9000 (jumbo), each a button with an accessible name, in a labelled group',
        !!card() && !!mtu && !!chip('Set the MTU of core ge-0/0/9 to 9000 (jumbo)') && (mtu.closest('.helpers') as HTMLElement).getAttribute('aria-label') === 'Suggestions for the MTU of core ge-0/0/9' && (mtu.closest('.field') as HTMLElement).querySelector('input[data-p*="mtu"]') !== null,
        Array.from(doc.querySelectorAll('#side-body .helpers button')).map((b) => b.getAttribute('aria-label')).join(' | '),
      );
      mtu!.focus();
      mtu!.click();
      await tick();
      check('a chip writes its value: one undo step, validated like typing', /\{id: ge-0\/0\/9, mac: 00:1c:73:aa:00:09, mtu: 1500, description: Spare\}|mtu: 1500/.test(app.exportText()) && md.canUndo() === 'Edit mtu' && md.valid);
      md.undo();
      (app as unknown as { afterEdit(n?: string): void }).afterEdit();
      await tick();
      // MAC: Generate on an interface without one
      app.select('iface:core:ge-0/0/4');
      await tick();
      const gen = q('#side-body [data-act="gen-mac"][aria-label="Generate MAC address for core ge-0/0/4"]') as HTMLButtonElement | null;
      check('a MAC field has Generate, named for its interface', !!gen && gen.textContent === 'Generate');
      gen!.click();
      await tick();
      const mac = (/ge-0\/0\/4[^\n]*mac: ([0-9a-f:]+)/.exec(app.exportText()) || ['', ''])[1];
      const b0 = parseInt(mac.slice(0, 2), 16);
      check('Generate writes a locally administered unicast MAC in the model’s style, unique, in one undo step', /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/.test(mac) && (b0 & 3) === 2 && md.canUndo() === 'Edit mac' && !md.findings.some((f) => f.check === 'duplicate-mac'), mac);
      md.undo();
      (app as unknown as { afterEdit(n?: string): void }).afterEdit();
      await tick();
      check('… undone: the file as it was', app.exportText() === yamlBefore);
      // VRF: a combobox of the VRFs in use, from the keyboard
      app.select('iface:core:ge-0/0/3');
      await tick();
      const vrf = q('#side-body input[role="combobox"][aria-label="VRF of core ge-0/0/3"]') as HTMLInputElement | null;
      const list = (): HTMLElement | null => (vrf ? doc.getElementById(vrf.getAttribute('aria-controls') || '') : null);
      check('the VRF field is an ARIA combobox (role, aria-autocomplete, aria-expanded, aria-controls a listbox), closed at first', !!vrf && vrf.getAttribute('aria-autocomplete') === 'list' && vrf.getAttribute('aria-expanded') === 'false' && !!list() && list()!.getAttribute('role') === 'listbox' && list()!.hidden);
      vrf!.focus();
      vrf!.value = 'c';
      vrf!.dispatchEvent(new Event('input', { bubbles: true }));
      await tick();
      const opts = Array.from(list()!.querySelectorAll('[role="option"]')).map((o) => o.textContent || '');
      check('typing opens the list: the VRFs whose name contains it, each with how often it is used', vrf!.getAttribute('aria-expanded') === 'true' && !list()!.hidden && opts.length === 1 && /^CORP\s*2 uses$/.test(opts[0]), opts.join(' | '));
      vrf!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
      await tick();
      const act = doc.getElementById(vrf!.getAttribute('aria-activedescendant') || '');
      check('↓ moves to an option (aria-activedescendant, aria-selected)', !!act && act.getAttribute('aria-selected') === 'true' && act.getAttribute('data-value') === 'CORP');
      vrf!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      await tick();
      check('Enter picks it: the VRF is written (one undo step)', /\{id: ge-0\/0\/3, ip: \[10\.20\.0\.1\/24, 10\.20\.1\.1\/24\], vrf: CORP/.test(app.exportText()) && md.canUndo() === 'Edit vrf');
      md.undo();
      (app as unknown as { afterEdit(n?: string): void }).afterEdit();
      await tick();
      // a name that differs only in case: flagged
      const vrf2 = q('#side-body input[role="combobox"][aria-label="VRF of core ge-0/0/3"]') as HTMLInputElement;
      vrf2.focus();
      vrf2.value = 'corp';
      vrf2.dispatchEvent(new Event('input', { bubbles: true }));
      await tick();
      const note = (vrf2.closest('.field') as HTMLElement).querySelector('.combo-note') as HTMLElement;
      check('a VRF name differing only in case from one in use is flagged as a probable typo (live)', !note.hidden && /“corp” differs from “CORP” only in case: probably a typo/.test(note.textContent || '') && note.getAttribute('aria-live') === 'polite');
      vrf2.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await tick();
      const list2 = doc.getElementById(vrf2.getAttribute('aria-controls') || '') as HTMLElement | null;
      check('Esc closes the list and keeps the selection', !!list2 && list2.hidden && vrf2.getAttribute('aria-expanded') === 'false' && app.session!.state.selected === 'iface:core:ge-0/0/3');
      vrf2.value = 'MGMT';
      vrf2.blur();
      // a new interface gets a placeholder id; a chip renames it after the device's pattern
      app.select('device:dist');
      await tick();
      click('#side-body [data-act="add-iface"]');
      await tick();
      const named = chip('Set the name of dist eth0 to xe-4');
      check('a new port can be named after the device’s other ports with one click (xe-4 after xe-3)', !!named, Array.from(doc.querySelectorAll('#side-body .helpers button')).map((b) => b.getAttribute('aria-label')).join(' | '));
      if (named) named.click();
      await tick();
      check('… a rename: one undo step', /id: xe-4|- xe-4/.test(app.exportText()) && md.canUndo() === 'Rename interface');
      md.undo();
      if (named) md.undo();
      (app as unknown as { afterEdit(n?: string): void }).afterEdit();
      await tick();
      // both themes: the chips are readable
      app.select('iface:core:ge-0/0/9');
      await tick();
      for (const theme of ['light', 'dark']) {
        app.theme.set(theme as 'light' | 'dark');
        await tick();
        const c = q('#side-body .helpers button') as HTMLElement;
        const cs = doc.defaultView!.getComputedStyle(c);
        const rgb = (s: string): number[] => ((/rgba?\(([^)]+)\)/.exec(s) || ['', '0,0,0'])[1].split(',').map((x) => parseFloat(x)));
        let bgEl: HTMLElement | null = c;
        let bg = rgb(cs.backgroundColor);
        while (bgEl && (rgb(doc.defaultView!.getComputedStyle(bgEl).backgroundColor)[3] === 0 || doc.defaultView!.getComputedStyle(bgEl).backgroundColor === 'transparent')) {
          bgEl = bgEl.parentElement;
          if (bgEl) bg = rgb(doc.defaultView!.getComputedStyle(bgEl).backgroundColor);
        }
        const hex = (v: number[]): string => '#' + v.slice(0, 3).map((x) => Math.round(x).toString(16).padStart(2, '0')).join('');
        const ratio = contrast(hex(rgb(cs.color)), hex(bg));
        check(`${theme} theme: the helper chips are readable (AA) and focusable buttons`, ratio >= 4.5 && c.tagName === 'BUTTON', ratio.toFixed(2));
      }
      check('the palette has the main helpers: Generate a MAC address (unavailable here: it has one, and says so), MTU 1500 for the selected interface', !!app.command('helper.mac') && /It has a MAC address already/.test(app.command('helper.mac')!.state(app).reason || '') && !!app.command('helper.mtu') && app.command('helper.mtu')!.state(app).enabled);
      app.runCommand('helper.mtu');
      await tick();
      check('… run from the palette: one undo step', md.canUndo() === 'Edit mtu' && /mtu: 1500/.test(app.exportText()));
      md.undo();
      (app as unknown as { afterEdit(n?: string): void }).afterEdit();
      app.select(null);
      md.markSaved();
    }

    // ------------------------------------------------ tool windows: Analyze and Simulate, no side tabs, no scenarios
    {
      app.loadExampleNamed('enterprise-wan.yaml');
      click('[data-view-btn="physical"]');
      await tick();
      const yamlBefore = app.exportText();
      const menuIds = (id: string): string[] => Array.from(doc.querySelectorAll(`#${id} [data-command]`)).map((e) => e.getAttribute('data-command') || '');
      check(
        'Analyze holds Overview, Communication (with Diagnose selected communication and Clear path trace), Resilience (single-component failures, outage impact, capacity), Design review (requirements, findings), Addressing, then Focus… and Exit focus; Simulate holds Start simulation…, Experiments… and Exit simulation',
        menuIds('analyze-menu').join(' ') === 'analyze.overview trace.open analyze.diagnose trace.exit analyze.spof analyze.outage analyze.capacity analyze.checks analyze.findings analyze.addressing focus.window focus.exit' && menuIds('simulate-menu').join(' ') === 'sim.start sim.experiments sim.exit' && Array.from(doc.querySelectorAll('#analyze-menu [data-command]')).every((e) => (e.getAttribute('data-command') === 'focus.window') === e.hasAttribute('aria-haspopup')),
        menuIds('analyze-menu').join(' ') + ' | ' + menuIds('simulate-menu').join(' '),
      );
      check('the side panel has no Analysis and no Simulation tab', !q('#side .tabs [data-tab="analysis"]') && !q('#side .tabs [data-tab="simulation"]') && doc.querySelectorAll('#side .tabs button[data-tab]').length === 6);
      // scenarios, X and the step keys are gone
      app.select('link:l-hq-isp1');
      (q('#canvas') as unknown as HTMLElement).focus();
      for (const key of ['x', '[', ']']) doc.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      await tick();
      check('X, [ and ] do nothing: there is no way to fail objects outside a simulation, and no scenarios', !app.simulationOn() && (q('#mode-banner') as HTMLElement).hidden && !app.commands.some((c) => /^sim\.(add|prev|next|save|templates|traffic)/.test(c.id)) && app.exportText() === yamlBefore);
      // Single points of failure: in the Analyze workspace
      click('#analyze-btn');
      (q('#btn-spof') as HTMLElement).click();
      await tick();
      const left = q('#ws-an-left') as HTMLElement;
      const rows = (): HTMLElement[] => Array.from(doc.querySelectorAll('[data-an-root] .spof-table tbody tr')) as HTMLElement[];
      check(
        'Analyze → Resilience: single-component failures enters the Analyze workspace: its panels named (Question, Evidence, Answer and results), the banner with Exit Analyze, Analyze marked in the menu bar; the filter has the focus; no modal dialog',
        app.analyzeTask() === 'resilience' && app.workspace() === 'analyze' && q('#sim-setup-title')!.textContent === 'Question' && q('#sim-actions-title')!.textContent === 'Evidence' && q('#sim-dock-title')!.textContent === 'Answer and results' && !(q('#mb-ws') as HTMLElement).hidden && /Exit Analyze/.test(q('#ws-exit-banner')!.textContent || '') && q('#analyze-btn')!.getAttribute('aria-current') === 'true' && doc.activeElement === q('#spof-filter') && !(q('#modal') as HTMLDialogElement).open && q('[data-an-task="resilience"]')!.getAttribute('aria-checked') === 'true',
      );
      // the service impact is checked in steps (the page stays usable): wait for it
      for (let k = 0; k < 400 && !app.spofServiceDone(); k++) await tick();
      const heads = Array.from(doc.querySelectorAll('[data-an-root] .spof-table thead th')).map((h) => (h.textContent || '').replace(/[▲▼]/g, '').trim());
      check(
        'what is evaluated is explained (on the left); the table at the bottom has separate measures, none summed — requirements no longer satisfied (most first), configured dependencies unavailable, devices disconnected, relations unavailable — and a status; Show in diagram on each row',
        /failing alone/.test(left.textContent || '') && /none is a business criticality or a probability/.test(left.textContent || '') && heads.slice(0, 7).join('|') === 'Element|Type|Requirements no longer satisfied|Configured dependencies unavailable|Devices disconnected|Relations unavailable|Status' && !heads.some((h) => /Structural impact/.test(h)) && app.spofServiceDone() && rows().length > 5 && q('[data-an-root] [data-spof-sort="reqs"]')!.closest('th')!.getAttribute('aria-sort') === 'descending' && rows().every((r) => !!r.querySelector('[data-spof-show]')) && !!q('#ws-an-dock .spof-table'),
        heads.join('|'),
      );
      const measure = (r: HTMLElement): number => parseInt(((r.children[2] as HTMLElement).textContent || '').replace(/^None affected.*/, '0'), 10) || 0;
      const impacts = rows().map(measure);
      check('the most requirements no longer satisfied first; every value explicit (a count or None affected, never a bare dash)', impacts.every((v, i) => i === 0 || impacts[i - 1] >= v) && rows().every((r) => Array.from(r.querySelectorAll('td[data-measure]')).every((c) => /^(\d|None affected|Checking|Not evaluated)/.test((c.textContent || '').trim()))), impacts.join(','));
      (q('[data-an-root] [data-spof-sort="element"]') as HTMLElement).click();
      await tick();
      const names = rows().map((r) => (r.firstElementChild as HTMLElement).textContent || '');
      check('a header sorts (aria-sort), and keeps the focus', q('[data-an-root] [data-spof-sort="element"]')!.closest('th')!.getAttribute('aria-sort') === 'ascending' && names.join('\n') === names.slice().sort((x, y) => (x.toLowerCase() < y.toLowerCase() ? -1 : x.toLowerCase() > y.toLowerCase() ? 1 : 0)).join('\n') && doc.activeElement === q('[data-an-root] [data-spof-sort="element"]'));
      const filter = q('#spof-filter') as HTMLInputElement;
      filter.focus();
      filter.value = 'hq-fw';
      filter.dispatchEvent(new Event('input', { bubbles: true }));
      await tick();
      check('the filter narrows the rows and says how many are shown; the focus stays in it', rows().length >= 1 && rows().length < impacts.length && rows().every((r) => /hq-fw/.test(r.textContent || '')) && / of \d+ single-component failures shown/.test(q('#spof-status')!.textContent || '') && doc.activeElement === filter);
      (q('[data-an-root] tr[data-spof="device:hq-fw"] [data-spof-show]') as HTMLElement).click();
      await tick();
      check('Show in diagram selects it in the diagram; Analyze stays', app.session!.state.selected === 'device:hq-fw' && app.analyzeTask() === 'resilience');
      (q('[data-an-root] tr[data-spof="device:hq-fw"]') as HTMLElement).click();
      await tick();
      check('a row selected: what its failure affects in the evidence panel (the four measures apart), the row marked, its objects in the diagram', app.analyzeSelection() === 'spof:device:hq-fw' && q('#ws-an-right #an-detail')!.getAttribute('data-ev-kind') === 'Failure impact' && /Requirements no longer satisfied[\s\S]*Configured dependencies unavailable[\s\S]*Devices disconnected[\s\S]*Relations unavailable/.test(q('#ws-an-right #an-detail')!.textContent || '') && !!q('[data-an-root] tr[data-spof="device:hq-fw"].an-selected') && !!q('#viewport [data-ref="device:hq-fw"].ws-sel'));
      (q('[data-an-root] tr[data-spof="device:hq-fw"] [data-spof-whatif]') as HTMLElement).click();
      await tick();
      check('Investigate on a row: Outage impact with the same component prepared — nothing analyzed yet, the keyboard on Analyze impact; Back returns', app.analyzeMode() === 'outage' && !!q('#ws-an-left [data-oi-pick="device:hq-fw"]') && !q('#ws-an-dock #oi-summary') && doc.activeElement === q('#oi-go') && /Back to Resilience/.test((q('#an-back') || { textContent: '' }).textContent || ''));
      (q('#oi-go') as HTMLElement).click();
      await tick();
      check('… Analyze impact: the comparison in the results, the outage’s component marked in the diagram, the model unchanged', /Outage: hq-fw/.test((q('#ws-an-dock #oi-summary') || { textContent: '' }).textContent || '') && !!q('#viewport [data-ref="device:hq-fw"].ws-sel') && app.exportText() === yamlBefore);
      filter.value = '';
      filter.dispatchEvent(new Event('input', { bubbles: true }));
      await tick();
      const csv = spofCsv(spofRows(app.session!.model, singlePointsOfFailure(app.session!.model)));
      check('the table as CSV: a header and a line per structural single point', /^element,type,cuts_off,relations_down,devices_cut_off,relations_down_count,structural_impact,services_unavailable,service_impact,requirements_unsatisfied,requirements,context\n/.test(csv) && csv.trim().split('\n').length === singlePointsOfFailure(app.session!.model).length + 1);
      // F6 / Shift+F6: the focus region by region: the right panel, the bottom panel, the left panel, the diagram
      (q('#canvas') as unknown as HTMLElement).focus();
      const regionOf = (): string => (['outline', 'canvas-wrap', 'side', 'sim-dock', 'toolwin'].find((id) => (q('#' + id) as HTMLElement).contains(doc.activeElement)) || 'none');
      const f6 = (shift = false): string => {
        doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'F6', shiftKey: shift, bubbles: true, cancelable: true }));
        return regionOf();
      };
      const seq = [f6(), f6(), f6(), f6()];
      const back = f6(true);
      check('F6 moves the keyboard focus region by region in the workspace (the right panel, the results, the left panel, the diagram), Shift+F6 back', seq.join() === 'side,sim-dock,outline,canvas-wrap' && back === 'outline', seq.join() + ' / ' + back);
      (q('#canvas') as unknown as HTMLElement).focus();
      // Esc in the diagram leaves Analyze: the editing panels again, the focus not lost
      doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await tick();
      check('Esc in the diagram leaves Analyze: the Objects list and the Inspector again; the focus not lost on the page', app.workspace() === 'edit' && !doc.body.hasAttribute('data-workspace') && !!q('#outline-body') && (q('#sim-dock') as HTMLElement).hidden && doc.activeElement !== doc.body && q('#analyze-btn')!.getAttribute('aria-current') !== 'true');
      check('nothing of this changes the model or adds an undo step', app.exportText() === yamlBefore && (q('#btn-undo') as HTMLButtonElement).disabled);
      // both themes: the workspace's panels and frame
      for (const theme of ['light', 'dark'] as const) {
        app.theme.set(theme);
        app.openSpof();
        await tick();
        const cs = doc.defaultView!.getComputedStyle(q('#sim-dock') as Element);
        const th = doc.defaultView!.getComputedStyle(q('[data-an-root] .spof-table th') as Element);
        const frame = doc.defaultView!.getComputedStyle(q('#canvas-wrap') as Element, '::after');
        check(`${theme} theme: the workspace has the theme’s panel colours, and the frame inside the diagram`, cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && th.color !== cs.backgroundColor && /inset/.test(frame.boxShadow || ''));
      }
      await app.exitWorkspace();
      // ---- the tool windows that remain (Saved views here): collapse, move, resize, dock, one at a time, Esc
      app.openSavedViews();
      await tick();
      const win = q('#toolwin') as HTMLElement;
      check('a tool window (Saved views): role dialog without aria-modal, labelled by its title, with a close button', app.toolWindow() === 'views' && win.getAttribute('role') === 'dialog' && !win.hasAttribute('aria-modal') && win.getAttribute('aria-labelledby') === 'tw-title' && q('#tw-title')!.textContent === 'Saved views' && !!q('#toolwin .tw-close[aria-label]'));
      (q('#toolwin .tw-collapse') as HTMLElement).click();
      await tick();
      check('Collapse folds it to its title bar (aria-expanded false); Expand opens it again', (q('#tw-body') as HTMLElement).hidden && q('#toolwin .tw-collapse')!.getAttribute('aria-expanded') === 'false');
      (q('#toolwin .tw-collapse') as HTMLElement).click();
      await tick();
      const g0 = app.windows()!.geometry()!;
      (q('#toolwin .tw-move') as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', shiftKey: true, bubbles: true, cancelable: true }));
      (q('#toolwin .tw-grip') as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
      await tick();
      const g1 = app.windows()!.geometry()!;
      check('the move handle and the resize grip work with the arrow keys (Shift: further)', g1.x === g0.x - 64 && g1.h === g0.h + 16, `${g0.x},${g0.h} → ${g1.x},${g1.h}`);
      app.openBrowse();
      await tick();
      check('opening another window replaces it (one at a time)', app.toolWindow() === 'browse' && doc.querySelectorAll('#toolwin').length === 1);
      app.openSavedViews();
      await tick();
      const g2 = app.windows()!.geometry()!;
      check('… and the window opens again where it was left, at its size (local storage)', g2.x === g1.x && g2.h === g1.h && g2.w === g1.w);
      (q('#toolwin .tw-dock') as HTMLElement).click();
      await tick();
      const r = win.getBoundingClientRect();
      const canvasR = (q('#canvas-wrap') as HTMLElement).getBoundingClientRect();
      check('Dock: a full-width panel at the bottom, under the diagram (it takes room, it covers nothing); the page doesn’t scroll', doc.body.classList.contains('tw-docked') && Math.abs(r.width - doc.documentElement.clientWidth) < 2 && r.top >= canvasR.bottom - 1 && doc.documentElement.scrollHeight <= doc.documentElement.clientHeight + 1 && q('#toolwin .tw-dock')!.getAttribute('aria-pressed') === 'true');
      (q('#toolwin .tw-dock') as HTMLElement).click();
      await tick();
      (q('#vw-name') as HTMLElement).focus();
      (q('#vw-name') as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await tick();
      check('Esc closes the window; the focus goes back to the main window (not lost on the page)', !app.toolWindowOpen() && win.hidden && doc.activeElement !== doc.body && !win.contains(doc.activeElement));
      for (const theme of ['light', 'dark'] as const) {
        app.theme.set(theme);
        app.openSavedViews();
        await tick();
        const cs = doc.defaultView!.getComputedStyle(win);
        check(`${theme} theme: a tool window has the theme’s panel colours and a border`, cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && cs.borderTopStyle !== 'none');
      }
      app.closeToolWindow();
      app.theme.set('dark');
      app.select(null);
      (app.mdoc as ModelDoc).markSaved();
    }

    // ------------------------------------------------ the protocol simulation (protocol-simulation.yaml), in both themes
    for (const theme of ['dark', 'light']) {
      app.theme.set(theme as 'light' | 'dark');
      try {
        doc.defaultView!.sessionStorage.removeItem('netatlas.sim.hidden');
        doc.defaultView!.sessionStorage.removeItem('netatlas.sim.params');
      } catch (e) {
        /* no storage */
      }
      app.loadExampleNamed('protocol-simulation.yaml');
      click('[data-view-btn="physical"]');
      await tick();
      const yamlBefore = app.exportText();
      const undoBefore = (app.mdoc as ModelDoc).canUndo();
      const startBtn = q('#btn-sim-start') as HTMLButtonElement;
      const exitBtn = q('#btn-sim-exit') as HTMLButtonElement;
      const cmd = (id: string): { enabled: boolean; reason?: string } => app.commands.find((c) => c.id === id)!.state(app);
      check(`${theme}: with a model and no simulation, Start simulation… is available and Exit simulation is not (menu and palette agree)`, !startBtn.disabled && exitBtn.disabled && cmd('sim.start').enabled && !cmd('sim.exit').enabled);
      // the previous tab and selection, to come back to after Exit
      app.select('device:core2');
      click('[data-tab="details"]');
      await tick();
      click('#simulate-btn');
      startBtn.click();
      await tick();
      // the start dialog: the protocols first and open, the layers' sections collapsed below; Start and Cancel
      const groups = Array.from(doc.querySelectorAll('#modal .pp-group .pp-gname')).map((g) => g.textContent || '');
      const heads = Array.from(doc.querySelectorAll('#modal .psec-toggle')).map((b) => `${(b.textContent || '').replace('▸', '')}|${b.getAttribute('aria-expanded')}`);
      const bodyKids = Array.from((q('#modal .modal-body') as HTMLElement).children).map((c) => c.className.split(' ')[0]);
      check(
        `${theme}: Start simulation… opens its dialog: the protocols first, open, grouped by layer with their counts, every one checked, the keyboard on the first; below, Layer 1 – Physical (8) … Layer 4 – Transport (8), collapsed; Cancel and Start`,
        bodyKids.indexOf('pp') >= 0 && bodyKids.indexOf('pp') < bodyKids.indexOf('psecs') && groups[0] === 'Layer 2 (4 of 4)' && groups.indexOf('Multicast (3 of 3)') > 0 && Array.from(doc.querySelectorAll('#modal input[data-sim-proto]')).every((b) => (b as HTMLInputElement).checked) &&
          doc.activeElement === q('#sim-pd-protos-p-arp') && /^ARP\d+ devices$/.test(((q('#sim-pd-protos-p-arp') as HTMLElement).closest('label') as HTMLElement).textContent || '') &&
          heads.join(' ') === 'Layer 1 – Physical (8)|false Layer 2 – Data link (7)|false Layer 3 – Network (8)|false Layer 4 – Transport (8)|false' && (q('#sim-pd-l1') as HTMLElement).hidden && !!q('#modal [data-value="start"].primary') && !!q('#modal [data-value="cancel"]'),
        `${groups.join(',')} | ${heads.join(' ')} | ${bodyKids.join(',')}`,
      );
      check(`${theme}: the dialog has the theme’s colours and fits the window; with the parameters collapsed nothing in it scrolls but the protocol list`, (() => {
        const body = q('#modal .modal-body') as HTMLElement;
        return doc.defaultView!.getComputedStyle(q('#modal')!).backgroundColor !== 'rgba(0, 0, 0, 0)' && (q('#modal') as HTMLElement).getBoundingClientRect().right <= doc.documentElement.clientWidth + 1 && body.scrollHeight <= body.clientHeight + 1;
      })());
      // Select all and Clear, for the list and for a group
      click('#sim-pd-protos-none');
      const none = Array.from(doc.querySelectorAll('#modal input[data-sim-proto]')).every((b) => !(b as HTMLInputElement).checked) && q('#modal .pp-count')!.textContent === '(0 of 18)';
      click('#sim-pd-protos-all');
      click('#modal [data-group-none="Traffic"]');
      check(`${theme}: Clear unticks every protocol, Select all ticks them again; a group’s Clear only its own, its count follows`, none && q('#modal .pp-group[data-group="Traffic"] .pp-gcount')!.textContent === '(0 of 4)' && q('#modal .pp-count')!.textContent === '(14 of 18)');
      // Senders: after the protocols, open, with core2 (selected in the diagram) preselected; the parameters below
      {
        const kids = Array.from((q('#modal .modal-body') as HTMLElement).children).map((c) => c.className.split(' ')[0]);
        const tg = q('#sim-pd-senders-toggle') as HTMLElement;
        check(
          `${theme}: Senders between the protocols and the parameters, open, its summary as its name; core2, selected in the diagram, preselected; grouped by type with counts, icons and L2 / L3 badges`,
          kids.indexOf('pp') < kids.indexOf('snd') && kids.indexOf('snd') < kids.indexOf('psecs') && tg.getAttribute('aria-expanded') === 'true' && (tg.textContent || '').replace('▸', '') === 'Senders (1 of 22): core2' &&
            Array.from(doc.querySelectorAll('#sim-pd-senders .snd-fold')).some((b) => /^▸Switches \(1 of \d+\)$/.test(b.textContent || '')) && !!q('#sim-pd-senders .snd-item svg.snd-icon') && !!q('#sim-pd-senders .snd-badge'),
          (tg.textContent || '') + ' ' + kids.join(','),
        );
        click('#sim-pd-senders-all');
      }
      (doc.querySelector('#modal [data-value="start"]') as HTMLElement).click();
      await tick();
      const ctl = app.simController()!;
      ctl.setPlaying(false);
      // (the clock ran for a moment before the pause: the start is read from the log)
      const fresh = ctl.sim.events().some((e) => e.t === 0 && /fresh start: empty ARP, neighbour and MAC tables, every adjacency down/.test(e.detail)) && !ctl.sim.events().some((e) => e.t === 0 && (e.kind === 'table' || (e.kind === 'state' && e.protocol === 'ospf')));
      await tick(50);
      check(
        `${theme}: Start starts it in the simulation layout; now Start is unavailable (“A simulation is already running”) and Exit is available`,
        app.simulationOn() && doc.body.getAttribute('data-sim') === 'on' && startBtn.disabled && /A simulation is already running/.test(startBtn.title) && !exitBtn.disabled && !cmd('sim.start').enabled && cmd('sim.start').reason === 'A simulation is already running' && cmd('sim.exit').enabled,
        startBtn.title,
      );
      const vis = (sel: string): boolean => {
        const e = q(sel) as HTMLElement | null;
        return !!e && e.getClientRects().length > 0 && e.getBoundingClientRect().width > 0;
      };
      check(
        `${theme}: the layout: Simulation setup in place of the Objects list, Actions in place of the Inspector’s tabs, the simulation panel under the diagram (no floating window); each region named by its heading`,
        vis('#sim-setup') && !vis('#outline-body') && vis('#sim-actions') && !vis('#side .tabs') && !vis('#side-body') && vis('#sim-dock') && !app.toolWindowOpen() &&
          q('#outline')!.getAttribute('aria-labelledby') === 'sim-setup-title' && q('#side')!.getAttribute('aria-labelledby') === 'sim-actions-title' && q('#sim-dock')!.getAttribute('aria-labelledby') === 'sim-dock-title' &&
          (q('#sim-dock') as HTMLElement).getBoundingClientRect().top >= (q('#canvas-wrap') as HTMLElement).getBoundingClientRect().bottom - 1 && doc.documentElement.scrollHeight <= doc.documentElement.clientHeight + 1,
      );
      check(
        `${theme}: the setup carries the dialog’s choice: the protocols open at the top (Traffic cleared), the parameters below with every layer collapsed`,
        q('#sim-setup .pp-count')!.textContent === '(14 of 18)' && !ctl.shown.has('icmp') && ctl.shown.has('arp') && Array.from(doc.querySelectorAll('#sim-setup .psec-toggle')).every((b) => b.getAttribute('aria-expanded') === 'false') &&
          (q('#sim-setup .pp') as HTMLElement).compareDocumentPosition(q('#sim-setup .psecs') as HTMLElement) === Node.DOCUMENT_POSITION_FOLLOWING,
      );
      click('#sim-setup-protos-all');
      const sim = ctl.sim;
      check(`${theme}: a fresh start at t = 0: every ARP and MAC table empty, no adjacency up`, fresh);
      check(`${theme}: the setup has Senders after the protocols, collapsed, with its summary; every device a sender: no badges`, q('#sim-setup-senders-toggle')!.getAttribute('aria-expanded') === 'false' && /^▸Senders \(all 22\)$/.test(q('#sim-setup-senders-toggle')!.textContent || '') && !q('#canvas .sim-sender'));
      {
        // each part by name, so a failure says which; read once the panel has settled: its texts are written on a refresh and the
        // status and the log sit side by side only once the dock has its width (a container query), later on a loaded machine
        const panelParts = (): string[] => {
          const bad: string[] = [];
          if (!q('#sim-play')?.classList.contains('primary')) bad.push('Pause not primary');
          if (!q('#sim-step')) bad.push('no Step');
          const speeds = Array.from((q('#sim-speed') as HTMLSelectElement | null)?.options || []).map((o) => o.value).join(' ');
          if (speeds !== '0.1 0.25 0.5 1 2 4') bad.push(`speeds “${speeds}”`);
          if ((q('#sim-pace') as HTMLSelectElement | null)?.value !== 'readable') bad.push(`pacing ${(q('#sim-pace') as HTMLSelectElement | null)?.value}`);
          if (!(q('#sim-skip') as HTMLInputElement | null)?.checked) bad.push('skipping idle time off');
          if (q('#sim-pace-text')?.textContent !== 'Readable · 3–5 s/hop · 1×') bad.push(`pacing text “${q('#sim-pace-text')?.textContent}”`);
          if (!/^t = /.test(q('#sim-time')?.textContent || '')) bad.push(`time “${q('#sim-time')?.textContent}”`);
          if (!q('#sim-exit')) bad.push('no Exit');
          if (!vis('#sd-status') || !vis('#sd-log') || vis('.sd-tabs')) bad.push(`status ${vis('#sd-status')}, log ${vis('#sd-log')}, tabs ${vis('.sd-tabs')}, dock ${Math.round((q('#sim-dock') as HTMLElement).getBoundingClientRect().width)} px`);
          return bad;
        };
        ctl.refresh(true);
        // up to 5 s: CI runs browser suites side by side
        for (let n = 0; n < 500 && panelParts().length; n++) await tick(10);
        const bad = panelParts();
        check(
          `${theme}: the simulation panel: Pause (primary), Step, the state, the speed 0.1×–4×, the pacing (Readable, Proportional), skipping idle time (on), what the pacing is, the time and Exit simulation; the status and the event log side by side`,
          bad.length === 0,
          bad.join('; '),
        );
      }
      // watch ARP resolve and OSPF reach Full
      ctl.runTo(20000);
      // (the panel takes its measured height on the next frames, as the rows are drawn)
      ctl.refresh(true);
      await tick(80);
      {
        // the panel: its header and three rows of each table by default, which is also its minimum
        const b = app.dockBounds();
        const dockH = (q('#sim-dock') as HTMLElement).getBoundingClientRect().height;
        check(`${theme}: the simulation panel is by default its header and three rows of the status and the log (its minimum), lower than the diagram`, b.dflt === b.min && Math.abs(dockH - b.min) < 1.5 && dockH < (q('#canvas-wrap') as HTMLElement).getBoundingClientRect().height, `${dockH} ${JSON.stringify(b)}`);
        // parallel: once the links are up, ARP, OSPF and PIM start together (within a few ms), and what waits says why
        const ev = ctl.sim.events();
        const firstOf = (f: (e: (typeof ev)[number]) => boolean): number => (ev.find(f) || { t: Infinity }).t;
        const starts = [firstOf((e) => e.kind === 'message' && e.what === 'ARP Request'), firstOf((e) => e.kind === 'message' && e.protocol === 'ospf' && e.what === 'Hello'), firstOf((e) => e.kind === 'message' && e.protocol === 'pim' && e.what === 'Hello')];
        check(`${theme}: independent exchanges run in parallel: ARP, OSPF and PIM Hellos start together once the links are up; waits are logged with their reason`, Math.max(...starts) - Math.min(...starts) < 5 && Math.min(...starts) >= 2000 && ev.some((e) => e.kind === 'wait' && / waiting for ARP /.test(e.detail)), starts.join(' '));
      }
      await tick();
      check(`${theme}: ARP resolves before the first unicast packets (requests and replies in the log; entries in the tables)`, sim.events().some((e) => e.protocol === 'arp' && /ARP Reply/.test(e.detail)) && sim.arpTable('core1').length > 0 && sim.arpTable('r1').length > 0);
      check(`${theme}: OSPF reaches Full on the ring`, sim.status().some((s) => s.protocol === 'ospf' && s.name.indexOf('ospf-r1-r3: r1 → r3') === 0 && s.state === 'Full'));
      // the pacing on screen: a little real time, every hop on its way, the clock never past one
      ctl.advance(400);
      ctl.refresh(true);
      const onWay = ctl.pacer.items.filter((it) => it.drawn && !it.f.hidden && it.f.view === 'physical' && ctl.pacer.state(it).phase === 'moving');
      check(`${theme}: labelled dots in the diagram, never more than the limit; no hop on screen has been passed by the simulated clock`, doc.querySelectorAll('#canvas .layer-sim .sim-dot').length <= 48 && onWay.every((it) => sim.now < (it.f.dropped !== undefined ? it.f.dropped : it.f.t0 + it.lat)), String(onWay.length));
      // the device menu and the Actions panel offer the same
      const r = (q('#canvas .node[data-ref="device:core1"]') as Element).getBoundingClientRect();
      app.select('device:core1');
      ctl.diagramClick('device:core1', r.left + 5, r.top + 5);
      await tick();
      const menuItems = Array.from(doc.querySelectorAll('.sim-menu [role="menuitem"]')).map((b) => b.textContent || '');
      check(`${theme}: clicking a Layer 3 switch in the simulation opens a menu there: its tables (ARP, MAC, connections, IGMP / MLD groups, querier election, multicast routes and snooping table), Send network packets…, Stop as sender, Highlight broadcast domain…, Power off, Shut an interface…`, menuItems.join('|') === 'Show ARP table|Show MAC table|Show connections|Send network packets…|Show IGMP / MLD groups|Show querier election|Show multicast routes|Show snooping table|Stop as sender|Highlight broadcast domain…|Power off|Shut an interface…', menuItems.join('|'));
      const acts = Array.from(doc.querySelectorAll('#sim-act-net .sim-ne-h button > span:last-child')).map((b) => b.textContent || '');
      const net = q('#sim-act-net') as HTMLElement;
      check(`${theme}: the Actions panel's Network events: six actions in order (Send network packets, Join multicast group, Leave multicast group, Start multicast stream, Interface actions, Start application), no object list and no table viewer; Active events below them`, acts.join('|') === 'Send network packets|Join multicast group|Leave multicast group|Start multicast stream|Interface actions|Start application' && !q('#sim-obj') && !/Show (ARP|MAC)/.test(net.textContent || '') && !!(net.compareDocumentPosition(q('#sim-act-events') as Node) & Node.DOCUMENT_POSITION_FOLLOWING), acts.join('|'));
      (doc.querySelector('.sim-menu [role="menuitem"]') as HTMLElement).click();
      ctl.runTo(21000);
      await tick();
      const stTab = (): string => (q('#sd-sttabs [aria-pressed="true"]') || { textContent: '' }).textContent || '';
      const st = q('#sim-status-table') as HTMLElement;
      check(`${theme}: Show ARP table: the simulation panel’s status side shows core1’s ARP table (its tab pressed), with column headers, the timers in effect and the timer scale; no floating table`,
        stTab() === 'ARP' && Array.from(st.querySelectorAll('thead th')).slice(0, 8).map((h) => h.textContent).join('|') === 'IP address|MAC address|Interface|VLAN|Type|State|Age|Expires in' && /ARP timeout5 min \(device\)/.test(st.textContent || '') && /Timer scalereal time/.test(st.textContent || '') && st.querySelectorAll('tbody tr[data-ip]').length > 0 && /\(simulated\)/.test(st.textContent || '') && !doc.querySelector('.sim-table-panel'));
      ctl.showTable('mac', 'acc-sw');
      await tick();
      check(`${theme}: Show MAC table of acc-sw: acc-sw is selected, its MAC table shown: MAC, VLAN, port, type, age, expires in; the aging time with its default`, app.session!.state.selected === 'device:acc-sw' && stTab() === 'MAC' && Array.from(st.querySelectorAll('thead th')).map((h) => h.textContent).join('|') === 'MAC address|VLAN|Port|Type|Age|Expires in' && /MAC aging time2 min \(device\)/.test(st.textContent || '') && st.querySelectorAll('tbody tr[data-mac]').length > 0);
      // the protocols shown change during the simulation without a restart
      const tBefore = sim.now;
      const arpBox = q('#sim-setup input[data-sim-proto="arp"]') as HTMLInputElement;
      arpBox.click();
      await tick();
      check(`${theme}: hiding ARP during the simulation: no restart, the same time, the table stays and keeps its entries; the log says hidden events still happen`, sim.now === tBefore && stTab() === 'MAC' && sim.arpTable('core1').length > 0 && /of hidden protocols not listed \(they still run\)/.test(q('#sim-log-note')!.textContent || '') && !ctl.shown.has('arp'));
      click('#sim-setup-protos-all');
      await tick();
      check(`${theme}: Select all shows every protocol again`, ctl.protocolEntries().every((e) => ctl.shown.has(e.id)) && arpBox.checked);
      ctl.showStatus();
      // fail the ring link from the diagram's menu: r3 notices at once, r1 when the dead interval expires; the traffic moves via r2
      const cab = (q('#canvas g.cable[data-ref="link:l-carrier-r3"]') as Element).getBoundingClientRect();
      ctl.diagramClick('link:l-carrier-r3', cab.left + cab.width / 2, cab.top + cab.height / 2);
      await tick();
      check(`${theme}: clicking a cable in the simulation offers Fail link and Highlight broadcast domain (no flapping: an interface's action)`, Array.from(doc.querySelectorAll('.sim-menu [role="menuitem"]')).map((b) => b.textContent).join('|') === 'Fail link|Highlight broadcast domain');
      (doc.querySelector('.sim-menu [role="menuitem"]') as HTMLElement).click();
      await tick();
      const tf = sim.now;
      ctl.runTo(tf + 45000);
      await tick();
      const dead = sim.events().find((e) => e.t > tf && e.device === 'r1' && /dead interval expired/.test(e.detail));
      const rerouted = sim.events().some((e) => e.t > tf && e.kind === 'route' && e.device === 'r2' && /10\.10\.10\.21 → 10\.30\.0\.10/.test(e.detail));
      check(`${theme}: failed: the dead interval expires at r1, and the users’ traffic is rerouted via r2; the Actions panel lists it with Restore`, !!dead && rerouted && (q('#sim-events li[data-ref="link:l-carrier-r3"] button') || { textContent: '' }).textContent === 'Restore', `dead ${!!dead} rerouted ${rerouted} down ${sim.downRefs().join(',')} t ${tf}→${sim.now}: ${q('#sim-failed')!.textContent}`);
      check(`${theme}: the diagram marks the failed cable (down); the banner says so`, !!q('#canvas [data-ref="link:l-carrier-r3"].sim-down') && /1 network event/.test(q('#sim-text')!.textContent || ''), q('#sim-text')!.textContent || '');
      // the table timers faster: entries age; the MAC entries are relearned on the new path after another failure
      (q('#sim-scale') as HTMLSelectElement).value = '60';
      (q('#sim-scale') as HTMLSelectElement).dispatchEvent(new Event('change', { bubbles: true }));
      ctl.showTable('mac', 'acc-sw');
      ctl.runTo(sim.now + 30000);
      await tick();
      check(`${theme}: at a timer scale of 1:60 entries age out or are refreshed (core1’s 300 s timeout is 5 s here), and the tables say so`, sim.events().some((e) => e.device === 'core1' && e.kind === 'table' && /refreshing|expired/.test(e.detail)) && /1:60/.test(st.textContent || ''));
      const coreMac = sim.engine.net.macs.get('core1:Vlan10')!.mac;
      const before = sim.macTable('acc-sw').find((x) => x.mac === coreMac);
      ctl.failLink('link:l-acc-core1');
      ctl.runTo(sim.now + 15000);
      await tick();
      const after = sim.macTable('acc-sw').find((x) => x.mac === coreMac);
      check(`${theme}: several events at once (a second failed cable); acc-sw learns core1’s MAC on the new path`, sim.netEvents().filter((e) => e.kind === 'fail').length === 2 && !!after && after.port === 'up2' && /up2/.test(st.textContent || ''), `${before && before.port} → ${after && after.port}`);
      ctl.restoreLink('link:l-acc-core1');
      ctl.restoreLink('link:l-carrier-r3');
      ctl.runTo(sim.now + 60000);
      const notFull = sim.status().filter((s) => s.protocol === 'ospf' && s.state !== 'Full' && !/ospf-cores/.test(s.name)).map((s) => s.name + ' ' + s.state);
      check(`${theme}: Restore link: the adjacencies form again with their full handshake`, !notFull.length, notFull.join('; '));
      // Interface actions: the device and interface chosen in the form (no selection needed), Start flapping there; Power off from the diagram
      const rxEnd = app.session!.model.index.links.get('l-rx')!.a;
      click('#sim-ne-iface-toggle');
      const setv = (id: string, v: string): void => {
        const e = q('#' + id) as HTMLSelectElement;
        e.value = v;
        e.dispatchEvent(new Event('change', { bubbles: true }));
      };
      setv('sim-i-dev', rxEnd.device);
      setv('sim-i-if', rxEnd.iface as string);
      click('#sim-i-flap');
      ctl.powerOff('br');
      await tick();
      const flapRow = q('#sim-events li[data-kind="flap"]') as HTMLElement | null;
      const evRows = Array.from(doc.querySelectorAll('#sim-events li[data-ref]')).map((li) => li.getAttribute('data-ref') + '|' + ((li.querySelector('button') || { textContent: '' }).textContent || ''));
      check(`${theme}: Interface actions: Start flapping for the interface chosen in the form: an event in progress with Stop flapping; Power off from the diagram: listed with Power on; the device is marked down`, !!flapRow && flapRow.getAttribute('data-status') === 'running' && !!flapRow.querySelector('button[data-op="stop"]') && evRows.indexOf('device:br|Power on') >= 0 && !!q('#canvas [data-ref="device:br"].sim-down') && /Active events \(\d\)/.test(q('#sim-act-events-h')!.textContent || ''), evRows.join(', '));
      (q('#sim-events li[data-ref="device:br"] button') as HTMLElement).click();
      ctl.stopFlap(`iface:${rxEnd.device}:${rxEnd.iface}`);
      ctl.runTo(sim.now + 70000);
      await tick();
      check(`${theme}: Power on: br boots for its boot time and its sessions start afresh; the flapping stopped is listed as stopped`, sim.events().some((e) => e.device === 'br' && /br has booted/.test(e.detail)) && !sim.netEvents().length && sim.actions().some((v) => v.kind === 'flap' && v.status === 'stopped'));
      // the setup's parameters: a change applies at once, is logged, and its collapsed layer says so
      (q('#sim-pw-l3-btn') as HTMLElement).click();
      const ttl = q('#sim-pw-ttl') as HTMLInputElement;
      ttl.value = '32';
      ttl.dispatchEvent(new Event('input', { bubbles: true }));
      ttl.dispatchEvent(new Event('change', { bubbles: true }));
      (q('#sim-pw-l3-btn') as HTMLElement).click();
      await tick();
      check(`${theme}: a parameter changed in the setup applies at once, is written to the event log, and its layer says “· 1 modified” while collapsed`, sim.params.simValue('ttl') === 32 && sim.events().some((e) => e.detail === 'Parameter changed: Default TTL / hop limit 64 → 32 (simulation)') && !!q('[data-param-row~="ttl"].modified') && q('#sim-pw-l3-btn')!.textContent === '▸Layer 3 – Network (8) · 1 modified' && q('#sim-pw-l3-btn')!.getAttribute('aria-expanded') === 'false');
      (q('#sim-pw-reset-all') as HTMLElement).click();
      await tick();
      // a device's Simulation section stays editable during the simulation (in the Actions panel); the change applies there; Undo takes it back
      app.select('device:core1');
      await tick();
      const simSec = q('#sim-act-attrs #fg-simulation') as HTMLElement | null;
      check(`${theme}: the selected device’s Simulation section is in the Actions panel, once (collapsed, its count in its name)`, !!simSec && /^Simulation \(\d+\)$/.test(simSec.textContent || '') && simSec.getAttribute('aria-expanded') === 'false' && doc.querySelectorAll('#fg-simulation').length === 1, simSec ? `${simSec.textContent} ${simSec.getAttribute('aria-expanded')}` : 'none');
      if (simSec) {
        simSec.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
        simSec.click();
        await tick();
        const f = q('#sim-attr-mac_aging') as HTMLInputElement;
        f.value = '90';
        f.dispatchEvent(new Event('change', { bubbles: true }));
        await tick();
        const changed = /mac_aging: 90/.test(app.exportText()) && sim.events().some((e) => e.detail === 'Parameter changed: MAC aging time on core1 5 min → 90 s (device)');
        app.undo();
        await tick();
        check(`${theme}: an override there is written to the model, applies at once (logged as device), and Undo takes it back during the simulation`, changed && !/mac_aging: 90/.test(app.exportText()) && sim.events().some((e) => e.detail === 'Parameter changed: MAC aging time on core1 90 s → 5 min (default)'));
      }
      // Layers 3 and 4: the storm of the lab's loop warned of; the dots' shapes; the packet inspector and Follow message; Send test; a broadcast domain; connections and sessions
      const storm = q('#sim-storm') as HTMLElement;
      const sc = doc.defaultView!.getComputedStyle(storm);
      check(`${theme}: the lab’s loop without spanning tree storms: the banner and the simulation panel warn (an alert, in the error colour)`, /⚠ broadcast storm in VLAN 1/.test(q('#sim-text')!.textContent || '') && !storm.hidden && storm.getAttribute('role') === 'alert' && sc.color !== sc.backgroundColor && /l-lab-/.test(storm.textContent || ''), storm.textContent || '');
      check(`${theme}: the dots’ shapes are explained: a circle unicast, a square broadcast, a diamond multicast`, doc.querySelectorAll('#sim-shapes svg').length === 3 && /unicast.*broadcast.*multicast/.test(q('#sim-shapes')!.textContent || ''));
      ctl.advance(300);
      const fi = ctl.pacer.items.find((it) => !!it.f.hdr && it.f.view === 'physical' && it.drawn);
      const fl = fi ? fi.f : sim.engine.flights.filter((f) => !!f.hdr && f.view === 'physical').slice(-1)[0];
      ctl.setPlaying(true);
      if (fl) ctl.inspectFlight(fl.id);
      await tick();
      const pi = q('.sim-table-panel[data-table="packet"]') as HTMLElement | null;
      const piHeads = pi ? Array.from(pi.querySelectorAll('.pi-layer h4')).map((h) => h.textContent || '') : [];
      check(`${theme}: a dot opens the packet inspector (its frame layer by layer, then its timing and its fidelity, inside the window) and pauses the simulation`, !!fl && !!pi && piHeads[0] === 'Layer 2 – Ethernet' && piHeads.slice(-3).join() === 'Payload,Timing,Fidelity' && /Waited for/.test(pi.textContent || '') && /Destination MAC/.test(pi.textContent || '') && pi.getBoundingClientRect().right <= doc.documentElement.clientWidth + 1 && !ctl.playing && q('#sim-play')!.textContent === 'Play', piHeads.join(', '));
      if (pi && fi) {
        (pi.querySelector('#pi-follow') as HTMLElement).click();
        await tick();
        check(`${theme}: Follow message: its conversation alone sets the pace; the simulation panel says so, with Stop following`, !!ctl.pacer.follow && ctl.pacer.follow.key === fi.key && !(q('#sim-follow') as HTMLElement).hidden && /^Following /.test(q('#sim-follow-text')!.textContent || '') && q('#pi-follow')!.textContent === 'Stop following');
        click('#sim-follow-stop');
      }
      if (q('.sim-table-panel[data-table="packet"] .st-close')) (q('.sim-table-panel[data-table="packet"] .st-close') as HTMLElement).click();
      ctl.sendTestFrom('pc1');
      await tick();
      const tSent = ctl.sendTest({ from: 'pc1', to: 'srv', kind: 'tcp', port: 22 });
      ctl.runTo(sim.now + 3000);
      await tick();
      check(`${theme}: Send network packets… from pc1 (its menu): the Actions panel’s form with pc1; a TCP connection to a closed port of srv is refused (RST), listed in Active events`, (q('#sim-t-from') as HTMLSelectElement).value === 'pc1' && /^Test sent/.test(tSent) && /connection refused: RST from 10\.30\.0\.10 \(srv\)/.test((q('#sim-events li[data-kind="send"]') || { textContent: '' }).textContent || ''), (q('#sim-events li[data-kind="send"]') || { textContent: '' }).textContent || '');
      {
        // a Send test's messages are marked Test (the SYN, the RST), in the log too; paused, Send sends now and waits for Play; Send and play plays
        const t = sim.tests()[0];
        const marked = sim.events().filter((e) => e.test === t.id && e.kind === 'message').map((e) => e.what);
        // (the log lists its newest events: filtered to the test's two ends, so the test's rows are among them whatever else ran)
        const lf = q('#sim-log-filter') as HTMLInputElement;
        lf.value = 'pc1 srv';
        lf.dispatchEvent(new Event('input'));
        ctl.refresh(true);
        await tick();
        const tags = doc.querySelectorAll('#sd-log .sim-test-tag').length;
        lf.value = '';
        lf.dispatchEvent(new Event('input'));
        const was = ctl.playing;
        ctl.setPlaying(false);
        const at = ctl.t;
        const m1 = ctl.sendTest({ from: 'pc1', to: 'srv', kind: 'icmp' });
        await tick();
        const sp = q('#sim-t-sendplay') as HTMLElement;
        const pausedOk = /^Sent at t = .* It starts when the simulation plays\.$/.test(m1) && ctl.t === at && sim.tests()[0].started === at && !sp.hidden && ctl.drawItems().some((d) => d.test);
        const m2 = ctl.sendTest({ from: 'pc1', to: 'srv', kind: 'icmp' }, true);
        await tick();
        const playOk = ctl.playing && sp.hidden && /^Test sent at t = /.test(m2);
        ctl.setPlaying(was);
        check(
          `${theme}: a Send test’s messages are marked Test (the SYN and the RST, in the log too); paused, Send sends at the current time and says it starts on Play; Send and play sends and plays`,
          marked.indexOf('TCP SYN') >= 0 && marked.indexOf('TCP RST') >= 0 && tags > 0 && pausedOk && playOk,
          `${marked.join(',')} · ${tags} tags · ${m1} · ${m2}`,
        );
      }
      ctl.highlightDomain({ dev: 'lab-h', iface: 'eth0' });
      await tick();
      const on = Array.from(doc.querySelectorAll('#canvas .node.bc-on')).map((n) => n.getAttribute('data-ref')).sort().join(',');
      check(`${theme}: Highlight broadcast domain of the lab host: its two switches and itself, the rest dimmed`, !!q('svg.has-bcdomain') && on === 'device:lab-h,device:lab-sw1,device:lab-sw2' && !!q('#canvas .node.bc-off'), on);
      ctl.clearDomain();
      await tick();
      ctl.showTable('conn', 'srv');
      await tick();
      const conn = !!q('#sim-status-table tr[data-state="LISTEN"]');
      ctl.showTable('fw', 'fw1');
      await tick();
      check(`${theme}: srv’s connections (its open port) and fw1’s session table, with its policy at the top`, conn && /Reject/.test((q('#sim-status-table .st-timers') || { textContent: '' }).textContent || ''));
      // multicast: the receivers get their streams; the tables; a join from a host's menu
      ctl.showTable('mroute', 'r1');
      await tick();
      const mrt = st.textContent || '';
      ctl.showTable('snoop', 'acc-sw');
      await tick();
      const snt = st.textContent || '';
      check(`${theme}: multicast: r1’s multicast routes (the RP, (*, G) and (S, G)), acc-sw’s snooping table, the members receiving`, /RP for 239\.1\.1\.1: 10\.255\.0\.1 \(r1\)/.test(mrt) && /\(\*, 239\.1\.1\.1\)/.test(mrt) && /239\.1\.1\.1/.test(snt) && sim.status().some((x) => x.name === 'pc1 member of 239.1.1.1' && x.state === 'Receiving'), sim.status().filter((x) => x.protocol === 'igmp').map((x) => x.name + ' ' + x.state).join('; '));
      ctl.multicastFrom('pc2', 'join');
      await tick();
      const jmsg = ctl.joinGroup('pc2', 'eth0', '239.4.4.4', []);
      await tick();
      check(`${theme}: Join multicast group… from a host's menu: that form opens with the host; the join listed, with Leave group`, (q('#sim-j-dev') as HTMLSelectElement).value === 'pc2' && q('#sim-ne-join-toggle')!.getAttribute('aria-expanded') === 'true' && /^pc2:eth0 → 239\.4\.4\.4: joining at t = /.test(jmsg) && !!q('#sim-events li[data-kind="join"] button[data-op="leave"]'), jmsg);
      (q('#sim-events li[data-kind="join"] button[data-op="leave"]') as HTMLElement).click();
      await tick();
      // the packet inspector pauses while in use: from a log message, then closed: playing again
      {
        ctl.setPlaying(true);
        const msg = q('#sim-log-table .sim-msg-btn') as HTMLElement | null;
        if (msg) msg.click();
        await tick();
        const paused = !ctl.playing && ctl.pausedBy === 'inspector' && q('#sim-state')!.textContent === 'Paused: inspecting packet';
        const pi = q('.sim-table-panel[data-table="packet"] .st-close') as HTMLElement | null;
        if (pi) pi.click();
        await tick();
        check(`${theme}: a log message opens the packet inspector and pauses (“Paused: inspecting packet”); closing it plays again`, !!msg && paused && ctl.playing && q('#sim-state')!.textContent === 'Playing');
        ctl.setPlaying(false);
      }
      // Senders during the simulation: pc1 alone; its badge; the others' messages counted, not listed
      {
        ctl.setSenders(['pc1']);
        ctl.runTo(sim.now + 6000);
        await tick();
        const { list, bySender } = ctl.logEvents();
        check(
          `${theme}: pc1 as the only sender: its badge, only its exchanges in the log (and those of Network events, always listed; the others counted), the change logged; every device again: no badge`,
          Array.from(doc.querySelectorAll('#canvas .sim-sender')).map((x) => x.getAttribute('data-sender')).join() === 'pc1' && list.filter((e) => e.kind === 'message' && e.t > sim.now - 6000).every((e) => e.sender === 'pc1' || e.origin === 'pc1' || e.test !== undefined) && bySender > 0 &&
            /messages from non-senders hidden/.test(q('#sim-log-note')!.textContent || '') && sim.events().some((e) => e.detail === 'Senders changed: pc1') && (q('#sim-setup-senders-toggle')!.textContent || '').indexOf('Senders (1 of 22): User PC') >= 0,
        );
        ctl.setSenders(app.session!.model.devices.map((x) => x.id));
        await tick();
      }
      // an export: a still picture with labelled arrows and the note; no sender or receiver marks
      ctl.advance(200);
      ctl.refresh(true);
      const svg = app.exportSvg();
      check(`${theme}: an export during the simulation: “Protocol simulation, t = …”, a still picture (arrows with labels, no moving dots, no marks of the moment)`, /Protocol simulation, t = /.test(svg) && !/class="sim-dot"/.test(svg) && !/sim-tx|sim-rx|sim-pulse|sim-trail/.test(svg));
      // Exit: the layout as before (the Details tab, core1 still selected: the last selection), the model unchanged, nothing to undo
      exitBtn.click();
      await tick();
      check(
        `${theme}: Exit simulation: the Objects list and the Inspector’s tabs again (the Details tab as before), the panel gone, Start available again; the model is as before (the Simulation edit was undone) and has no new undo step`,
        !app.simulationOn() && !doc.body.hasAttribute('data-sim') && vis('#outline-body') && vis('#side .tabs') && !vis('#sim-dock') && !vis('#sim-setup') && q('#side .tabs .active')!.getAttribute('data-tab') === 'details' && q('#side')!.getAttribute('aria-label') === 'Inspector' &&
          !doc.querySelector('.sim-table-panel') && !startBtn.disabled && app.exportText() === yamlBefore && (app.mdoc as ModelDoc).canUndo() === undoBefore,
      );
    }
    // ------------------------------------------------ DHCP and DNS (campus-services.yaml), in both themes
    for (const theme of ['light', 'dark'] as const) {
      app.theme.set(theme);
      app.loadExampleNamed('campus-services.yaml');
      app.setView('physical');
      await tick();
      const errs = app.mdoc ? (app.mdoc as ModelDoc).result.errors.length + (app.mdoc as ModelDoc).result.warnings.length : -1;
      // (a device's services: a line of badges under its type, every service in its tooltip)
      const srvNode = q('#canvas [data-ref="device:srv"]');
      const badges = srvNode ? [Array.from(srvNode.querySelectorAll('.dev-sub tspan, .dev-sub')).map((t) => t.textContent || '').join('\n'), (srvNode.querySelector(':scope > title') || { textContent: '' }).textContent || ''] : [];
      const holes = Array.from(doc.querySelectorAll('#canvas [data-field="lease"]')).map((t) => t.textContent);
      check(
        `${theme}: campus-services: no problem; srv has its DHCP and DNS badges (a line under its type, every service in its tooltip), the DHCP clients a reserved lease line; the legend lists both servers`,
        errs === 0 && /DHCP · DNS/.test(badges[0] || '') && /DHCP server \(DHCP\), DNS server \(DNS\)/.test(badges[1] || '') && holes.length === 3 && holes.every((t) => t === 'lease: assigned in a simulation') &&
          legendOf(app.session!.model, 'physical').sections.some((x) => x.items.some((i) => /^DHCP server/.test(i.label)) && x.items.some((i) => /^DNS server/.test(i.label))),
        `${errs} ${badges.join('|')} ${holes.join('|')}`,
      );
      // the Services card on srv: both boxes ticked, a scope with its fields, the zone with its derived records
      app.select('device:srv');
      await tick();
      click('[data-tab="edit"]');
      await tick();
      const dhcpBox = q('#side-body input[data-act="netsvc"][data-svc="dhcp"]') as HTMLInputElement | null;
      const dnsBox = q('#side-body input[data-act="netsvc"][data-svc="dns"]') as HTMLInputElement | null;
      const card = (dhcpBox && dhcpBox.closest('[data-group="netservices"]')) as HTMLElement | null;
      check(
        `${theme}: srv’s Edit tab has the Services card: DHCP server and DNS server ticked; two scopes and the zone campus.example, whose records from the model’s DNS names are listed read-only`,
        !!dhcpBox && dhcpBox.checked && !!dnsBox && dnsBox.checked && !!card && card.querySelectorAll('[data-card*="scopes"]').length === 2 && /Zone campus\.example/.test(card.textContent || '') && /web\.campus\.example/.test(card.textContent || ''),
      );
      // the simulation (every protocol and sender, the default parameters: earlier choices are not carried over here): leases in the reserved lines, marked; the tables; the indicator
      app.startProtocolSimulation({ protocols: protocolEntriesOf(app.session!.model).map((e) => e.id), params: {}, senders: app.session!.model.devices.map((d) => d.id) });
      await tick();
      const ctl = app.simController()!;
      ctl.setPlaying(false);
      ctl.runTo(8000);
      ctl.refresh(true);
      await tick(80);
      const leases = Array.from(doc.querySelectorAll('#canvas [data-field="lease"]')).map((t) => t.textContent || '').sort();
      check(
        `${theme}: in the simulation the clients’ leases are written into their reserved lines with “(DHCP lease)” (lap1 its reserved address; pc2 through the relay)`,
        leases.join() === '10.10.10.100/24 (DHCP lease),10.10.10.21/24 (DHCP lease),10.10.20.100/24 (DHCP lease)' && doc.querySelectorAll('#canvas .lease-on').length === 3,
        leases.join(' | '),
      );
      const ev = ctl.sim.events();
      check(
        `${theme}: DORA in parallel (the DISCOVERs within a few ms), pc2’s through the relay; DNS by name before the connection`,
        (() => {
          const disc = ev.filter((e) => e.kind === 'message' && e.what === 'DHCPDISCOVER' && /^DHCPDISCOVER from/.test(e.detail)).map((e) => e.t);
          return disc.length >= 3 && Math.max(...disc) - Math.min(...disc) < 5 && ev.some((e) => /^core relays DHCPDISCOVER from pc2/.test(e.detail)) && ev.some((e) => /^DHCPOFFER from srv .* 10\.10\.20\.100\/24, lease 4 h/.test(e.detail)) &&
            ev.some((e) => e.kind === 'message' && e.protocol === 'dns' && /web\.campus\.example/.test(e.detail));
        })(),
        ev.filter((e) => e.kind === 'message' && /^DHCP|^DNS/.test(e.what)).slice(0, 8).map((e) => e.detail.slice(0, 60)).join(' | '),
      );
      const shown = async (kind: string, dev: string, re: RegExp): Promise<boolean> => {
        const ok = ctl.showTable(kind as never, dev);
        await tick(60);
        const panel = q('#sd-status');
        return ok && !!panel && re.test(panel.textContent || '');
      };
      const tables = [await shown('dhcp', 'srv', /DHCP leases of srv[\s\S]*10\.10\.10\.21/), await shown('dnszone', 'srv', /DNS zone of srv[\s\S]*www/), await shown('dnscache', 'pc1', /DNS cache of pc1[\s\S]*web\.campus\.example/)];
      ctl.showStatus();
      check(`${theme}: Show DHCP leases (srv), Show DNS zone (srv) and Show DNS cache (pc1) show their tables in the panel’s status side`, tables.every((x) => x), tables.join());
      const wrap = q('#canvas-wrap') as HTMLElement;
      const after = doc.defaultView!.getComputedStyle(wrap, '::after');
      const badge = q('.sim-badge') as HTMLElement;
      check(
        `${theme}: the indicator: a solid 2 px inset border that catches no click, and the “Simulation running” label`,
        /inset/.test(after.boxShadow) && /2px/.test(after.boxShadow) && after.pointerEvents === 'none' && !!badge && /Simulation running/.test(badge.textContent || '') && doc.defaultView!.getComputedStyle(badge).borderTopStyle === 'solid',
        after.boxShadow,
      );
      const liveOf = (e: Element | null): Element | null => (e ? e.closest('[aria-live]:not([aria-live="off"]), [role="status"], [role="alert"], [role="log"]') : null);
      check(
        `${theme}: the ticking simulation clock is in no live region (the banner text, the status bar marker); a screen reader hears Playing / Paused and the end only`,
        !!q('#sim-text') && !liveOf(q('#sim-text')) && !!q('#status .sim-marker-text') && q('#status .sim-marker-text')!.closest('[aria-hidden="true"]') !== null && !q('#sim-state-live')!.textContent!.match(/t = /) && q('#sim-ended-live')!.textContent === '',
        `${liveOf(q('#sim-text'))} / ${q('#sim-state-live')!.textContent}`,
      );
      (q('#btn-sim-exit') as HTMLButtonElement).click();
      await tick();
      check(`${theme}: Exit simulation: the end is said once, in the polite live region`, q('#sim-ended-live')!.textContent === 'Simulation stopped.' && q('#sim-ended-live')!.getAttribute('role') === 'status');
      check(
        `${theme}: Exit simulation from srv’s Edit tab: no “Editing is paused” notice or disabled Exit simulation is left, the form takes input, the Objects list can add again; the Edit tab as before, with the last selection (pc1, from Show DNS cache)`,
        !q('.lock-note') && !q('#side-body [data-command="sim.exit"]') && !q('#side-body fieldset[disabled]') && !!q('#side-body input:not([disabled])') &&
          Array.from(doc.querySelectorAll('#outline [data-act="add-entity"]')).every((b) => !(b as HTMLButtonElement).disabled) &&
          q('#side .tabs .active')!.getAttribute('data-tab') === 'edit' && app.session!.state.selected === 'device:pc1',
      );
      check(`${theme}: after the simulation the reserved lines say again that the lease is assigned in a simulation`, Array.from(doc.querySelectorAll('#canvas [data-field="lease"]')).every((t) => t.textContent === 'lease: assigned in a simulation'));
    }
    app.theme.set('dark');

    // ------------------------------------------------ viewer interactions
    app.loadExampleNamed('enterprise-wan.yaml');
    click('[data-view-btn="physical"]');
    const svg = doc.getElementById('canvas') as unknown as SVGSVGElement;
    const vp = doc.getElementById('viewport') as unknown as SVGGElement;
    const pe = (type: string, x: number, y: number): PointerEvent =>
      new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 7, button: 0, isPrimary: true });
    const devEl = q('#viewport g.device[data-ref="device:hq-fw"] .dev-box') as unknown as SVGGraphicsElement;
    const r = devEl.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    devEl.dispatchEvent(pe('pointerdown', cx, cy));
    svg.dispatchEvent(pe('pointerup', cx, cy));
    check('click selects a device (and opens it in the editor)', !!app.session && app.session.state.selected === 'device:hq-fw' && (q('#side-body .inspector [data-t="id"]') as HTMLInputElement).value === 'hq-fw');
    const typeSel = (Array.from(doc.querySelectorAll('#side-body .inspector select[data-p]')) as HTMLSelectElement[]).find((x) => {
      const p = JSON.parse(x.getAttribute('data-p') || '[]');
      return p.length === 3 && p[0] === 'devices' && p[2] === 'type';
    });
    const typeOpts = typeSel ? Array.from(typeSel.options).map((o) => o.textContent).join('|') : '';
    check(
      'device type is chosen from the 15 types by display name',
      !!typeSel && typeSel.value === 'firewall' && typeOpts === 'Select device type|' + DEVICE_TYPES.map((t) => t.label).join('|') && typeSel.options.length === 16,
      typeOpts,
    );
    devEl.dispatchEvent(pe('pointerdown', cx, cy));
    svg.dispatchEvent(pe('pointermove', cx + 60, cy + 30));
    svg.dispatchEvent(pe('pointermove', cx + 120, cy + 60));
    svg.dispatchEvent(pe('pointerup', cx + 120, cy + 60));
    {
      const dm = app.mdoc as ModelDoc;
      const fw = dm.result.model!.layout.physical.get('hq-fw');
      check(
        'dragging a device stores its position in the model (physical view only, one undo step)',
        !!fw && dm.dirty && dm.canUndo() === 'Move hq-fw' && dm.hasStoredLayout('physical') && !dm.hasStoredLayout('logical'),
        JSON.stringify(fw),
      );
      check('status after dragging: Physical "Manually adjusted", Logical still "Auto-arranged"', status('physical') === 'manual' && status('logical') === 'auto', status('physical') + ' / ' + status('logical'));
      {
        const bs = STRATS.map(arrangeBtn);
        check(
          'the Auto-arrange options show it: none is selected, all three can be clicked; the group’s hover text and accessible description say "manually adjusted"',
          shows('physical', 'manual') && bs.every((b) => !b.disabled && b.tagName === 'BUTTON' && b.getAttribute('aria-pressed') === 'false' && doc.defaultView!.getComputedStyle(b).cursor !== 'not-allowed') && q('#arrange-group')!.getAttribute('aria-describedby') === 'arrange-status',
          JSON.stringify(shown()) + ' ' + arrangeLook(),
        );
      }
      check('every Auto-arrange option is enabled while the view matches none of them', STRATS.every((st) => !arrangeBtn(st).disabled));
    }
    const t0 = vp.getAttribute('transform');
    const sr = svg.getBoundingClientRect();
    svg.dispatchEvent(pe('pointerdown', sr.left + 5, sr.top + 5));
    svg.dispatchEvent(pe('pointermove', sr.left + 105, sr.top + 55));
    svg.dispatchEvent(pe('pointerup', sr.left + 105, sr.top + 55));
    const t1 = vp.getAttribute('transform');
    check('dragging the background pans', t0 !== t1, `${t0} -> ${t1}`);
    svg.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -300, clientX: sr.left + 200, clientY: sr.top + 200 }));
    check('mouse wheel zooms', vp.getAttribute('transform') !== t1);
    doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
    check('undo reverts the drag (and the stored positions)', !(app.mdoc as ModelDoc).hasStoredLayout('physical'));
    check('status after undo: back to "Auto-arranged"', status('physical') === 'auto' && status('logical') === 'auto');
    check(
      '… and Default is selected and disabled (the view is arranged with it); the description says so',
      shows('physical', 'auto') && /arranged with Default/.test(shown().desc) && arrangeBtn('default').getAttribute('aria-pressed') === 'true' && !arrangeBtn('compact').disabled && !arrangeBtn('structured').disabled,
      JSON.stringify(shown()) + ' ' + arrangeLook(),
    );
    {
      // a disabled Auto-arrange option can't be triggered: not by a click, a touch / pointer press, Enter / Space on it, or the A key
      const dm = app.mdoc as ModelDoc;
      const undoBefore = dm.canUndo();
      const yamlBefore = app.exportText();
      const b = arrangeBtn('default');
      const r = b.getBoundingClientRect();
      b.click();
      b.dispatchEvent(pe('pointerdown', r.left + 5, r.top + 5));
      b.dispatchEvent(pe('pointerup', r.left + 5, r.top + 5));
      b.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      b.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
      doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
      await tick(10);
      check(
        'a disabled Auto-arrange does nothing by mouse, touch, keyboard or the A shortcut (no dialog, no undo step, no stored layout, YAML unchanged)',
        b.disabled && doc.activeElement !== b && !q('#modal[open]') && dm.canUndo() === undoBefore && !dm.hasStoredLayout('physical') && app.exportText() === yamlBefore,
        `${dm.canUndo()}`,
      );
    }
    {
      const panelShown = (): boolean => {
        const o = q('#outline') as HTMLElement;
        const r = o.getBoundingClientRect();
        const cs = doc.defaultView!.getComputedStyle(o);
        const c = (q('#canvas-wrap') as HTMLElement).getBoundingClientRect();
        // visible, with content, and beside the diagram (not on top of it)
        return cs.display !== 'none' && cs.visibility === 'visible' && r.width >= 150 && r.height > 200 && o.querySelectorAll('.ol-item').length > 10 && (r.right <= c.left + 1 || r.top >= c.bottom - 1);
      };
      const noToggle = !q('#btn-outline') && !Array.prototype.some.call(doc.querySelectorAll('header.topbar button'), (b: Element) => /Model/.test(b.textContent || '')) && !doc.body.classList.contains('no-outline');
      const a = panelShown();
      app.select('device:hq-fw');
      const b = panelShown();
      click('[data-view-btn="logical"]');
      const c = panelShown();
      app.select('relation:gre-muc');
      const d2 = panelShown();
      click('[data-view-btn="physical"]');
      app.select(null);
      check('there is no Model toggle button; the model panel is always visible (while selecting objects and switching views) and never covers the diagram', noToggle && a && b && c && d2 && panelShown(), JSON.stringify([noToggle, a, b, c, d2]));
    }
    doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'l', bubbles: true }));
    check('keyboard shortcut L switches to the logical view', doc.body.getAttribute('data-view') === 'logical');
    check('switching views: the button shows the status of the view on screen', shows('logical', 'auto'), JSON.stringify(shown()));
    doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    check('Escape clears the selection', !!app.session && app.session.state.selected === null);

    click('[data-view-btn="logical"]');
    const ipsec = q('#viewport g.rel[data-ref="relation:ipsec-muc"] .tube-outer');
    const gre = q('#viewport g.rel[data-ref="relation:gre-muc"] .tube-outer');
    const ospf = q('#viewport g.rel[data-ref="relation:ospf-muc"] .rel-line');
    const w = (e: Element | null): number => (e ? parseFloat(e.getAttribute('stroke-width') || '0') : 0);
    check(
      'OSPF drawn inside GRE (both bound to the tunnel interfaces: narrower, on the same path); IPsec, bound to the underlay ports, on its own path',
      !!ipsec && !!gre && !!ospf && w(ospf) < w(gre) && ospf!.getAttribute('d') === gre!.getAttribute('d') && gre!.getAttribute('d') !== ipsec!.getAttribute('d'),
    );
    check('custom protocol MACsec rendered', !!q('#viewport g.rel.proto-macsec'));
    const svgText = app.exportSvg();
    check(
      'SVG export is standalone: resolved colours as attributes, an explicit background, no stylesheet, no CSS variable, no prefers-color-scheme, no script, no external refs',
      /^<svg[\s\S]*<rect class="export-background"[^>]*fill="#[0-9a-f]{6}"[\s\S]*relation:gre-muc[\s\S]*<\/svg>$/.test(svgText) && !/<style|var\(--|prefers-color-scheme|<script|https?:\/\/(?!www\.w3\.org)/.test(svgText),
      (svgText.match(/<style|var\(--[a-z-]*|prefers-color-scheme/g) || []).slice(0, 5).join(', '),
    );
    {
      // the exported file is parsed and laid out on its own, as a viewer would, and measured with real font metrics
      type Box = { x: number; y: number; w: number; h: number };
      const measure = (text: string, sel = 'g.svg-legend'): { ok: boolean; labels: string[]; why: string; box: Box } => {
        const parsed = new DOMParser().parseFromString(text, 'image/svg+xml').documentElement as unknown as SVGSVGElement;
        const holder = doc.createElement('div');
        // off screen at its natural size (scaled down to nothing, text metrics become meaningless)
        holder.setAttribute('style', 'position:absolute;left:-30000px;top:0;width:6000px;height:6000px;visibility:hidden');
        parsed.setAttribute('id', 'export-canvas');
        holder.appendChild(doc.importNode(parsed, true));
        doc.body.appendChild(holder);
        const root = holder.firstChild as SVGSVGElement;
        const why: string[] = [];
        const lg = root.querySelector(sel) as SVGGElement | null;
        let at: Box = { x: 0, y: 0, w: 0, h: 0 };
        const vpEl = root.querySelector('#viewport') as SVGGElement;
        let labels: string[] = [];
        if (!lg) why.push('no legend in the file');
        else {
          labels = Array.prototype.map.call(lg.querySelectorAll('text'), (t: Element) => t.textContent) as string[];
          const vb = (root.getAttribute('viewBox') || '').split(' ').map(Number);
          const tr = /translate\(([-0-9.]+) ([-0-9.]+)\)/.exec(lg.getAttribute('transform') || '') || ['', '0', '0'];
          const lb = lg.getBBox();
          const box = { x: Number(tr[1]) + lb.x, y: Number(tr[2]) + lb.y, w: lb.width, h: lb.height };
          at = box;
          const db = vpEl.getBBox();
          const frame = lg.querySelector('.lg-box') as SVGRectElement;
          if (!(box.x >= db.x + db.width)) why.push(`legend (x ${box.x}) is not right of the diagram (ends at ${db.x + db.width})`);
          if (!(box.x >= vb[0] && box.y >= vb[1] && box.x + box.w <= vb[0] + vb[2] && box.y + box.h <= vb[1] + vb[3])) why.push('legend is clipped by the viewBox ' + vb.join(' '));
          if (!(db.x >= vb[0] - 1 && db.y >= vb[1] - 1 && db.x + db.width <= vb[0] + vb[2] + 1 && db.y + db.height <= vb[1] + vb[3] + 1)) why.push('diagram is clipped by the viewBox');
          // measured text stays inside the legend's frame
          if (lb.width > Number(frame.getAttribute('width')) + 1 || lb.height > Number(frame.getAttribute('height')) + 1) why.push(`text leaves the frame (${lb.width} > ${frame.getAttribute('width')})`);
          const size = parseFloat(doc.defaultView!.getComputedStyle(lg.querySelector('.lg-label') as Element).fontSize);
          if (!(size >= 11)) why.push('label font size ' + size);
          if (lg.querySelector('use, image, foreignObject')) why.push('legend refers to content outside the file');
          if (Number(root.getAttribute('width')) !== Math.round(vb[2]) || Number(root.getAttribute('height')) !== Math.round(vb[3])) why.push('width/height do not match the viewBox');
        }
        doc.body.removeChild(holder);
        return { ok: !why.length, labels, why: why.join('; '), box: at };
      };
      const lgL = measure(svgText);
      check(
        'SVG export (logical view) contains its own legend: protocols and symbols, beside the diagram, not clipped, text inside its frame',
        lgL.ok && lgL.labels[0] === 'Legend — logical view' && ['IPsec', 'GRE', 'OSPF', 'MACsec *', 'IP network'].every((x) => lgL.labels.indexOf(x) >= 0),
        lgL.why + ' // ' + lgL.labels.join(' | '),
      );
      click('[data-view-btn="physical"]');
      const physText = app.exportSvg();
      const lgP = measure(physText);
      check(
        'SVG export (physical view) contains its own legend: device types, cable media, speed, locations',
        lgP.ok && lgP.labels[0] === 'Legend — physical view' && ['Router', 'Firewall', 'Fiber', 'Copper', '100G', 'site', 'rack'].every((x) => lgP.labels.indexOf(x) >= 0) && lgP.labels.indexOf('IPsec') < 0 &&
          !/<script|https?:\/\/(?!www\.w3\.org)/.test(physText),
        lgP.why + ' // ' + lgP.labels.join(' | '),
      );
      {
        // the networks overview: its own titled box in the legend's style, beside the legend, per view
        const apart = (a: Box, b: Box): boolean => a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
        const nwL = measure(svgText, 'g.svg-networks');
        const nwP = measure(physText, 'g.svg-networks');
        check(
          'SVG exports of both views contain a separate, titled "Networks" box: beside the diagram and the legend, not clipped, text inside its frame',
          nwL.ok && nwP.ok && nwL.labels[0] === 'Networks — logical view' && nwP.labels[0] === 'Networks — physical view' && apart(nwL.box, lgL.box) && apart(nwP.box, lgP.box) && nwL.box.x >= lgL.box.x + lgL.box.w && nwP.box.x >= lgP.box.x + lgP.box.w,
          nwL.why + ' // ' + nwP.why,
        );
        check(
          'the Networks box names each network with its prefix and VLAN (enterprise WAN: “Users” 10.10.10.0/24 · VLAN 10)',
          nwP.labels.some((x) => /10\.10\.10\.0\/24 · VLAN 10/.test(x)) && nwL.labels.some((x) => /10\.10\.10\.0\/24 · VLAN 10/.test(x)) && /<g class="svg-networks"/.test(physText),
          nwP.labels.join(' | '),
        );
        check('the diagram on screen has no Networks box drawn into it (export only)', !q('#canvas .svg-networks'));
      }
      // a model with several disconnected components and an unconnected device
      app.loadExampleNamed('metro-ring.yaml');
      const mP = measure(app.exportSvg());
      click('[data-view-btn="logical"]');
      const mL = measure(app.exportSvg());
      check('disconnected components (metro ring): the legend is beside all of them in both views', mP.ok && mL.ok, mP.why + ' // ' + mL.why);
      {
        // view-specific lists: a network that only loopbacks are in belongs to the logical picture alone
        app.loadText(FIXTURES.find((e) => e.name === 'editor-new-network.yaml')!.text, 'editor-new-network.yaml', 'example');
        click('[data-view-btn="physical"]');
        const p = measure(app.exportSvg(), 'g.svg-networks');
        click('[data-view-btn="logical"]');
        const l = measure(app.exportSvg(), 'g.svg-networks');
        (q('#opt-networks') as HTMLInputElement).click();
        const hidden = measure(app.exportSvg(), 'g.svg-networks');
        (q('#opt-networks') as HTMLInputElement).click();
        const has = (m: { labels: string[] }, name: string): boolean => m.labels.indexOf(name) >= 0;
        check(
          'the Networks box lists only the networks of the exported view (loopback network: logical only; port networks: physical)',
          p.ok && l.ok && has(p, 'Core link') && has(p, 'Management') && !has(p, 'Router loopbacks') && has(l, 'Router loopbacks') && has(l, 'Core link') && p.labels.some((x) => /^2 of 3 in the model/.test(x)),
          p.labels.join(' | ') + ' // ' + l.labels.join(' | '),
        );
        check(
          'with network nodes switched off, the logical list holds only what the drawn relations and loopbacks use',
          hidden.ok && has(hidden, 'Router loopbacks') && !has(hidden, 'Core link') && !has(hidden, 'Management'),
          hidden.labels.join(' | '),
        );
        app.loadExampleNamed('minimal.yaml');
        const none = measure(app.exportSvg(), 'g.svg-networks');
        check('a view without relevant networks says so in the box (clear empty state)', none.ok && none.labels[0] === 'Networks — logical view' && none.labels.some((x) => /The model defines no networks\./.test(x)), none.labels.join(' | '));
        app.loadExampleNamed('metro-ring.yaml');
        click('[data-view-btn="logical"]');
      }
      check('the diagram on screen has no legend drawn into it (export only)', !q('#canvas .svg-legend'));
      app.loadExampleNamed('enterprise-wan.yaml');
      click('[data-view-btn="logical"]');
    }
    click('[data-view-btn="physical"]');
    app.select('relation:gre-muc');
    check('selecting GRE tunnel highlights its physical path (3 cables)', count('.cable.hl') === 3, String(count('.cable.hl')));
    app.select(null);

    // ------------------------------------ device filter: Devices, Labels, Groups / Locations, Networks
    {
      if (app.mdoc) app.mdoc.markSaved();
      app.loadExampleNamed('enterprise-wan.yaml');
      click('[data-view-btn="physical"]');
      const s = (): NonNullable<typeof app.session> => app.session!;
      const md = (): ModelDoc => app.mdoc as ModelDoc;
      const hint = q('#filter-hint') as HTMLElement;
      const btn = q('#devices-btn') as HTMLButtonElement;
      const right = (Array.prototype.map.call(doc.querySelectorAll('#view-filters > .devices-wrap, #view-filters > .types-wrap, #view-filters > label.opt:not([hidden])'), (e: Element) => (e.textContent || '').replace(/\s+/g, ' ').trim()) as string[]);
      const vis = (sel: string): boolean => !!q(sel) && (q(sel) as HTMLElement).offsetParent !== null;
      check(
        'top-right diagram controls: Devices (all selected), Device types (all), Labels, Groups / Locations, in both views; Networks and Routes only in the logical view; no Underlay, Endpoints or Servers switches',
        /^Devices: all \(15\)/.test(right[0] || '') && /^Device types: All/.test(right[1] || '') && right[2] === 'Labels' && right[3] === 'Groups / Locations' && right[4] === 'Networks' && right[5] === 'Routes' && right.length === 6 && !q('#opt-underlay') &&
          (q('#opt-labels') as HTMLInputElement).checked && (q('#opt-groups') as HTMLInputElement).checked && vis('#opt-groups') && !vis('#opt-networks') && !vis('#opt-routes') && (q('#opt-routes') as HTMLInputElement).checked && !btn.disabled && hint.hidden && !s().isFiltered() &&
          !q('#opt-type-endpoint') && !q('#opt-type-server') && vis('#types-btn') && !(q('#types-btn') as HTMLButtonElement).disabled,
        right.join(' | '),
      );
      const fullPhys = JSON.stringify(Array.from(s().positionsFor('physical')));
      const yaml = app.exportText();
      const undo = md().canUndo();
      btn.click();
      await tick();
      const boxes = (): HTMLInputElement[] => Array.prototype.slice.call(doc.querySelectorAll('#devices-list input[type="checkbox"]'));
      check('the Devices panel lists every device, all selected, with Select all and Clear', !(q('#devices-panel') as HTMLElement).hidden && boxes().length === 15 && boxes().every((b) => b.checked) && btn.getAttribute('aria-expanded') === 'true' && !!q('#devices-all') && !!q('#devices-none'));
      const keep = ['hq-rtr1', 'hq-rtr2', 'hq-fw', 'hq-core1', 'isp1-pe', 'inet'];
      for (const b of boxes()) {
        if (keep.indexOf(b.getAttribute('data-device') || '') >= 0) continue;
        b.checked = false;
        b.dispatchEvent(new Event('change', { bubbles: true }));
      }
      await tick();
      const shownDevices = (): string[] => (Array.prototype.map.call(doc.querySelectorAll('#viewport g.device'), (e: Element) => (e.getAttribute('data-ref') || '').slice(7)) as string[]).sort();
      check(
        'deselecting devices shows a filtered physical view of the 6 selected devices, with the temporary-positions hint and the count on the button',
        shownDevices().join() === keep.slice().sort().join() && !hint.hidden && (hint.textContent || '').indexOf('Filtered-view positions are temporary and are not saved in YAML.') >= 0 && hint.getAttribute('role') === 'status' &&
          /Devices: 6 of 15/.test(btn.textContent || '') && btn.classList.contains('filtered') && /showing 6 of 15 devices/.test(q('#status')!.textContent || '') &&
          !q('#viewport [data-ref="link:l-hq-isp2"]') && !!q('#viewport [data-ref="link:l-rtr1-fw"]') && !q('#viewport [data-ref="group:branch-muc"]') && !!q('#viewport [data-ref="group:hq-core"]'),
        shownDevices().join(),
      );
      check('the hint is outside the diagram (never part of an export)', !q('#canvas #filter-hint') && !/not saved in YAML/.test(app.exportSvg()));
      (q('#devices-find') as HTMLInputElement).value = 'hq-';
      q('#devices-find')!.dispatchEvent(new Event('input', { bubbles: true }));
      const rows = (Array.prototype.filter.call(doc.querySelectorAll('#devices-list label'), (l: HTMLElement) => !l.hidden) as HTMLElement[]).length;
      (q('#devices-panel') as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      check('the panel filters its list without changing the selection, and Esc closes it', rows === 7 && (q('#devices-panel') as HTMLElement).hidden && doc.activeElement === btn && s().selectedDevices().size === 6, String(rows));
      // a move in the filtered view is temporary
      check('the filtered view starts auto-arranged (Default) for its devices; the Auto-arrange group says so', status('physical') === 'auto' && (q('#arrange-group') as HTMLElement).getAttribute('data-filtered') === 'true' && /^The filtered physical view is arranged with Default/.test(shown().desc) && shown().title === shown().desc && arrangeLook() === 'done', shown().desc + ' ' + arrangeLook());
      {
        const el2 = q('#viewport g.device[data-ref="device:hq-fw"] .dev-box') as unknown as SVGGraphicsElement;
        const rr = el2.getBoundingClientRect();
        const x = rr.left + rr.width / 2;
        const y = rr.top + rr.height / 2;
        el2.dispatchEvent(pe('pointerdown', x, y));
        svg.dispatchEvent(pe('pointermove', x + 80, y + 40));
        svg.dispatchEvent(pe('pointermove', x + 160, y + 80));
        svg.dispatchEvent(pe('pointerup', x + 160, y + 80));
      }
      const moved = JSON.stringify(s().positionsFor('physical').get('hq-fw'));
      check(
        'dragging in a filtered view moves the device for now only: no undo step, no stored position, the YAML unchanged; the status says "moved"',
        app.exportText() === yaml && md().canUndo() === undo && !md().hasStoredLayout('physical') && status('physical') === 'manual' && /temporarily moved/.test(shown().desc) && !md().dirty,
        `${moved} ${md().canUndo()} ${status('physical')}`,
      );
      click('[data-view-btn="logical"]');
      await tick();
      const logShown = shownDevices();
      check(
        'switching views: the logical view of the same devices, auto-arranged on its own (no move leaks), relations only among them',
        status('logical') === 'auto' && logShown.every((d) => keep.indexOf(d) >= 0) && logShown.indexOf('hq-rtr1') >= 0 && !q('#viewport [data-ref="relation:gre-muc"]') && !!q('#viewport [data-ref="relation:ibgp-hq"]') && (vis('#opt-networks') || !!q('#more-filters #opt-networks')),
        logShown.join(),
      );
      click('[data-view-btn="physical"]');
      check('back in the physical view, its temporary move is still there', JSON.stringify(s().positionsFor('physical').get('hq-fw')) === moved && status('physical') === 'manual');
      // Groups / Locations hides frames, never devices
      (q('#opt-groups') as HTMLInputElement).click();
      const hiddenFrames = count('g.group');
      const devsNoFrames = shownDevices().join();
      (q('#opt-groups') as HTMLInputElement).click();
      check('Groups / Locations off hides the frames and keeps every device in place; on brings them back', hiddenFrames === 0 && devsNoFrames === keep.slice().sort().join() && count('g.group') >= 3 && JSON.stringify(s().positionsFor('physical').get('hq-fw')) === moved);
      // Auto-arrange in a filtered view: the subset only, temporary, no confirmation needed
      click('#btn-arrange-default');
      await tick(10);
      check('Auto-arrange in a filtered view re-arranges the shown devices only, temporarily: no dialog, YAML and undo unchanged', !q('#modal[open]') && status('physical') === 'auto' && app.exportText() === yaml && md().canUndo() === undo, status('physical'));
      // Select all: the complete diagram with its saved positions, unchanged
      btn.click();
      click('#devices-all');
      await tick();
      check(
        'Select all restores the complete diagram exactly as it was, hides the hint and gives Auto-arrange its normal meaning back',
        !s().isFiltered() && hint.hidden && JSON.stringify(Array.from(s().positionsFor('physical'))) === fullPhys && count('g.device') === 15 && /Devices: all \(15\)/.test(btn.textContent || '') && (q('#arrange-group') as HTMLElement).getAttribute('data-filtered') === null && /^The physical view is arranged with Default/.test(shown().desc) && app.exportText() === yaml,
      );
      (q('#devices-panel') as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    }

    // ------------------------------------ selection context in the element lists
    {
      const olItems = (): HTMLButtonElement[] => Array.from(doc.querySelectorAll('#outline-body .ol-item[data-ref]')) as HTMLButtonElement[];
      const total = olItems().length;
      const olBtn = (ref: string): HTMLButtonElement | null => doc.querySelector(`#outline-body .ol-item[data-ref="${ref}"]`) as HTMLButtonElement | null;
      // outline and diagram agree with the model-derived context; nothing hidden, reordered or disabled
      const ctxOk = (ref: string): [boolean, string] => {
        const s = app.session!;
        const ctx = selectionContext(s.model, ref);
        const keep = relatedRefs(s.model, ref);
        const bad: string[] = [];
        if (!ctx || s.state.selected !== (ref.indexOf('hub:') === 0 ? 'relation:' + ref.slice(4) : ref)) bad.push('session selection ' + s.state.selected);
        const items = olItems();
        if (items.length !== total) bad.push(`entries ${items.length}/${total}`);
        for (const b of items) {
          const r = b.getAttribute('data-ref') as string;
          const want = contextState(ctx, r);
          if (b.getAttribute('data-ctx') !== want) bad.push(`${r}: ${b.getAttribute('data-ctx')} ≠ ${want}`);
          if (b.disabled || b.tabIndex < 0 || b.hidden || doc.defaultView!.getComputedStyle(b).display === 'none' || doc.defaultView!.getComputedStyle(b).visibility !== 'visible') bad.push(r + ' not usable');
        }
        if (doc.querySelectorAll('#outline-body .ctx-selected').length !== 1) bad.push('not exactly one selected entry');
        const hint = q('#outline-body .ol-ctx-hint');
        if (!hint || hint.getAttribute('data-related') !== String(ctx ? ctx.related.size : -1)) bad.push('hint');
        // the hint names what the marks mean and nothing else (no "others dimmed"); the dimming itself is still there
        else if ((hint.textContent || '').trim() !== `▸ selected · • related (${ctx ? ctx.related.size : 0})`) bad.push('hint text "' + hint.textContent + '"');
        if (items.some((b) => b.getAttribute('data-ctx') === 'unrelated') && !q('#outline-body .ol-item.ctx-unrelated')) bad.push('unrelated entries are not dimmed');
        // the diagram highlights (at least) the list context, and nothing outside relatedRefs
        const drawn = Array.from(doc.querySelectorAll('#viewport [data-ref]'));
        for (const e of drawn) {
          const r = e.getAttribute('data-ref') as string;
          if (e.classList.contains('hl') !== keep.has(r)) bad.push('diagram ' + r);
          if (ctx && (r === ctx.selected || ctx.related.has(r)) && !e.classList.contains('hl')) bad.push('diagram misses ' + r);
        }
        return [!bad.length, bad.slice(0, 6).join('; ')];
      };
      const stateOf = (ref: string): string | null => (olBtn(ref) ? olBtn(ref)!.getAttribute('data-ctx') : 'missing');
      const clickDevice = (ref: string): void => {
        const box = q(`#viewport g.device[data-ref="${ref}"] .dev-box`) as unknown as SVGGraphicsElement;
        const b = box.getBoundingClientRect();
        box.dispatchEvent(pe('pointerdown', b.left + b.width / 2, b.top + b.height / 2));
        svg.dispatchEvent(pe('pointerup', b.left + b.width / 2, b.top + b.height / 2));
      };

      check('no selection: list entries at normal prominence', olItems().every((b) => !b.hasAttribute('data-ctx')) && !(q('#outline-body .ol-ctx-hint') || { textContent: '' }).textContent);
      /**
       * where every row and its label is, and how wide the menu is: must not change with the selection
       * (on a touch screen the selected row shows its quick actions at its end, which may only shorten its label)
       */
      const geo = (): string => {
        const ol = q('#outline') as HTMLElement;
        const rows = olItems().map((b) => {
          const r = (b.closest('.ol-row') as HTMLElement).getBoundingClientRect();
          const l = (b.querySelector('.ol-label') as HTMLElement).getBoundingClientRect();
          return `${b.getAttribute('data-ref')}@${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.width)}/${Math.round(l.left)}`;
        });
        return rows.join(';') + `|${ol.clientWidth}|${ol.scrollWidth}|${ol.offsetWidth}`;
      };
      const firstDiff = (a: string, b: string): string => {
        const x = a.split(';');
        const y = b.split(';');
        for (let i = 0; i < Math.max(x.length, y.length); i++) if (x[i] !== y[i]) return `${x[i]} → ${y[i]}`;
        return '';
      };
      const geo0 = geo();
      clickDevice('device:muc-sw');
      const geoSel = geo();
      let [ok, why] = ctxOk('device:muc-sw');
      check('diagram click on muc-sw: lists and diagram show the same selection context', ok, why);
      check(
        '… muc-sw selected; its cables and group directly related; the neighbour router (only via a cable) and others dimmed',
        stateOf('device:muc-sw') === 'selected' && stateOf('link:l-muc-sw') === 'related' && stateOf('link:l-muc-ap') === 'related' && stateOf('group:branch-muc') === 'related' &&
          stateOf('device:muc-rtr') === 'unrelated' && stateOf('device:hq-fw') === 'unrelated' && stateOf('relation:ospf-muc') === 'unrelated',
      );
      const selEl = olBtn('device:muc-sw')!;
      const relEl = olBtn('link:l-muc-sw')!;
      const unEl = olBtn('device:hq-fw')!;
      const view = doc.defaultView!;
      check(
        'states differ without colour: marker / bar / weight, and text for screen readers',
        selEl.getAttribute('aria-current') === 'true' && !!selEl.querySelector('.ctx-mark.sel') && view.getComputedStyle(selEl).fontWeight === '600' && view.getComputedStyle(selEl).boxShadow !== 'none' &&
          !!relEl.querySelector('.ctx-mark.rel') && !unEl.querySelector('.ctx-mark.sel, .ctx-mark.rel') && !(unEl.querySelector('.ctx-mark') as HTMLElement).textContent &&
          /\(selected\)/.test(selEl.textContent || '') && /\(directly related\)/.test(relEl.textContent || '') && /\(not related\)/.test(unEl.textContent || ''),
      );
      check('dimmed entries stay readable (not transparent, not hidden)', view.getComputedStyle(unEl).opacity === '1' && view.getComputedStyle(unEl).visibility === 'visible');
      unEl.focus();
      const focused = doc.activeElement === unEl;
      unEl.click();
      [ok, why] = ctxOk('device:hq-fw');
      check('an unrelated entry is focusable and selectable; the context moves to it', focused && ok && stateOf('device:hq-fw') === 'selected' && stateOf('device:muc-sw') === 'unrelated', why);
      const geoSwitch = geo();
      doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      const geoClear = geo();
      check(
        'the left menu does not move when selecting, switching or clearing: same width, every entry and its label in the same place; the selection hint has its own fixed row',
        geoSel === geo0 && geoSwitch === geo0 && geoClear === geo0 && !!q('#outline-body .ol-tools .ol-ctx-hint'),
        firstDiff(geo0, geoSel) || firstDiff(geo0, geoSwitch) || firstDiff(geo0, geoClear),
      );

      const fromOutline: Array<[string, () => boolean]> = [
        ['link:l-muc-sw', () => stateOf('device:muc-sw') === 'related' && stateOf('device:muc-rtr') === 'related' && stateOf('link:l-muc-ap') === 'unrelated'],
        ['network:net-transit', () => stateOf('device:hq-rtr1') === 'related' && stateOf('relation:ospf-hq-area0') === 'related' && stateOf('device:muc-rtr') === 'unrelated'],
        // carried over IPsec directly; the cables IPsec rides on are only indirect (the diagram still shows that path)
        ['relation:gre-muc', () => stateOf('relation:ipsec-muc') === 'related' && stateOf('relation:ospf-muc') === 'related' && stateOf('link:l-muc-inet') === 'unrelated' && count('.cable.hl') === 3],
        ['group:hq-core', () => stateOf('device:hq-core1') === 'related' && stateOf('group:hq') === 'related' && stateOf('group:hq-edge') === 'unrelated' && stateOf('device:hq-rtr1') === 'unrelated'],
        ['protocol:macsec', () => stateOf('relation:macsec-peer') === 'related' && stateOf('device:hq-core1') === 'unrelated' && count('g.rel.proto-macsec.hl') + count('.hl') > 0],
        ['device:muc-sw', () => stateOf('link:l-muc-sw') === 'related'],
      ];
      for (const [ref, extra] of fromOutline) {
        olBtn(ref)!.click();
        [ok, why] = ctxOk(ref);
        check(`selecting ${ref.split(':')[0]} ${ref.split(':')[1]} from the list: direct relations related, indirect ones dimmed`, ok && extra(), why);
      }
      app.select('relation:gre-muc');
      click('[data-view-btn="logical"]');
      [ok, why] = ctxOk('relation:gre-muc');
      check('switching to the logical view keeps lists and diagram consistent (no stale highlighting)', ok, why);
      app.showTab('relations');
      const li = (r: string): string => {
        const b = q(`#side-body .rel-list button.ref[data-goto="${r}"]`);
        return b && b.parentElement ? b.parentElement.className : 'missing';
      };
      check('right-hand Relations list shows the same context', li('relation:gre-muc') === 'ctx-selected' && li('relation:ipsec-muc') === 'ctx-related' && li('relation:syslog-fw') === 'ctx-unrelated', [li('relation:gre-muc'), li('relation:ipsec-muc'), li('relation:syslog-fw')].join(' '));
      (q('#side-body .rel-list button.ref[data-goto="relation:ospf-muc"]') as HTMLButtonElement).click();
      [ok, why] = ctxOk('relation:ospf-muc');
      check('selecting in the right-hand list updates the left list and the diagram', ok && stateOf('relation:ospf-muc') === 'selected' && stateOf('relation:gre-muc') === 'related', why);
      click('[data-view-btn="physical"]');
      [ok, why] = ctxOk('relation:ospf-muc');
      check('… and switching back to the physical view as well', ok, why);
      app.select('iface:muc-rtr:wan0');
      [ok, why] = ctxOk('iface:muc-rtr:wan0');
      check('selecting a port marks its device; its cable and relations are related', ok && stateOf('device:muc-rtr') === 'selected' && stateOf('link:l-muc-inet') === 'related' && stateOf('relation:ipsec-muc') === 'related' && stateOf('link:l-muc-sw') === 'unrelated', why);
      doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      check(
        'clearing the selection returns every entry to normal prominence',
        app.session!.state.selected === null && olItems().every((b) => !b.hasAttribute('data-ctx')) && !(q('#outline-body .ol-ctx-hint') || { textContent: '' }).textContent && count('.dim') === 0 && count('.hl') === 0,
      );
    }

    // ------------------------------------ device-type visibility: the Device types filter
    {
      if (app.mdoc) app.mdoc.markSaved();
      app.loadExampleNamed('device-types.yaml');
      const s = (): NonNullable<typeof app.session> => app.session!;
      const md = (): ModelDoc => app.mdoc as ModelDoc;
      const tbtn = q('#types-btn') as HTMLButtonElement;
      const tpanel = q('#types-panel') as HTMLElement;
      // the checkbox of a type in the (opened) Device types panel
      const tbox = (k: string): HTMLInputElement => {
        if (tpanel.hidden) tbtn.click();
        return q(`#types-list input[data-type-keys="${k}"]`) as HTMLInputElement;
      };
      const ep = { click: (): void => tbox('endpoint').click(), get checked(): boolean { return tbox('endpoint').checked; } };
      // (the example's server is a hypervisor: its row's keys are "server:hypervisor")
      const svBox = (): HTMLInputElement => {
        if (tpanel.hidden) tbtn.click();
        return q('#types-list label[data-type-row="server"] input') as HTMLInputElement;
      };
      const sv = { click: (): void => svBox().click(), get checked(): boolean { return svBox().checked; } };
      const m = s().model;
      const typed = (t: string): string[] => m.devices.filter((d) => d.type === t).map((d) => d.id);
      const eps = typed('endpoint');
      const srv = typed('server');
      const onScreen = (): string[] => (Array.prototype.map.call(doc.querySelectorAll('#viewport g.device'), (e: Element) => (e.getAttribute('data-ref') || '').slice(7)) as string[]).sort();
      const inSvg = (svgText: string, id: string): boolean => svgText.indexOf(`data-ref="device:${id}"`) >= 0;
      const posOf = (view: 'physical' | 'logical'): string => JSON.stringify(Array.from(s().positionsFor(view)));
      const yaml = app.exportText();
      const undo = md().canUndo();
      const full = { physical: posOf('physical'), logical: posOf('logical') };
      tbtn.click();
      await tick();
      const rows = Array.prototype.map.call(doc.querySelectorAll('#types-list label:not(.tp-sub)'), (r: Element) => [r.getAttribute('data-type-row'), ((r.querySelector('span') as HTMLElement).textContent || '').trim(), (r.querySelector('.tp-count') as HTMLElement).textContent]) as string[][];
      const used = DEVICE_TYPES.filter((t) => m.devices.some((d) => d.type === t.id));
      check(
        'Device types: next to Devices, "Device types: All" for a new model; one checked row per type the model uses, by its display name and in the format\'s order, with its number of devices; types the model does not use are left out',
        /^Device types: All/.test(tbtn.textContent || '') && tbtn.getAttribute('aria-expanded') === 'true' && rows.length === used.length && rows.every((r, i) => r[0] === used[i].id && r[1] === used[i].label && Number(r[2]) === m.devices.filter((d) => d.type === used[i].id).length) &&
          Array.prototype.every.call(doc.querySelectorAll('#types-list input'), (b: HTMLInputElement) => b.checked && !b.disabled) && (q('#devices-btn') as HTMLElement).parentElement!.nextElementSibling === tbtn.parentElement && rows.find((r) => r[0] === 'endpoint')![2] === '2',
        JSON.stringify(rows),
      );
      check('the panel is a labelled dialog; the first type has the focus after the keyboard opens it (Arrow Down), and Esc closes it and returns the focus', (() => {
        tpanel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        const closed = tpanel.hidden && doc.activeElement === tbtn && tbtn.getAttribute('aria-expanded') === 'false';
        tbtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
        const first = q('#types-list input') as HTMLElement;
        return closed && !tpanel.hidden && doc.activeElement === first && tpanel.getAttribute('role') === 'dialog' && /Device types/.test(tpanel.getAttribute('aria-label') || '');
      })());
      for (const view of ['physical', 'logical'] as const) {
        click(`[data-view-btn="${view}"]`);
        await tick();
        const before = onScreen();
        const pos = new Map(s().positionsFor(view));
        ep.click();
        await tick();
        const noEp = onScreen();
        const svgNoEp = app.exportSvg();
        const png = await app.exportPng();
        const kept = Array.from(s().positionsFor(view)).every(([id, p]) => !m.index.devices.has(id) || (!!pos.get(id) && pos.get(id)!.x === p.x && pos.get(id)!.y === p.y));
        const epLinks = m.links.filter((l) => eps.indexOf(l.a.device) >= 0 || eps.indexOf(l.b.device) >= 0);
        check(
          `${view} view: Endpoint off hides the endpoints and what depends on them, on screen and in the SVG and PNG exports; every other device stays where it was; the button and the status bar say "${used.length - 1} of ${used.length}"`,
          eps.every((id) => noEp.indexOf(id) < 0 && !inSvg(svgNoEp, id)) && noEp.every((id) => before.indexOf(id) >= 0) && noEp.length > 0 && kept && png.width > 0 && png.height > 0 && s().isFiltered() &&
            !(q('#filter-hint') as HTMLElement).hidden && epLinks.every((l) => !q(`#viewport [data-ref="link:${l.id}"]`) && svgNoEp.indexOf(`data-ref="link:${l.id}"`) < 0) && (view === 'logical' || epLinks.length > 0) &&
            new RegExp(`^Device types: ${used.length - 1} of ${used.length}`).test(tbtn.textContent || '') && tbtn.classList.contains('filtered') && /off: Endpoint/.test(tbtn.getAttribute('aria-label') || '') &&
            new RegExp(`device types: ${used.length - 1} of ${used.length} \\(off: Endpoint\\)`).test(q('#status')!.textContent || ''),
          `${noEp.join()} kept=${kept} ${tbtn.textContent}`,
        );
        sv.click();
        await tick();
        const none = onScreen();
        const svgNone = app.exportSvg();
        check(`${view} view: Server off as well hides both types; the export follows`, eps.concat(srv).every((id) => none.indexOf(id) < 0 && !inSvg(svgNone, id)) && none.length > 0 && !sv.checked && !ep.checked && /off: .*Endpoint/.test(tbtn.getAttribute('aria-label') || '') && /off: .*Server/.test(tbtn.getAttribute('aria-label') || ''), none.join());
        ep.click();
        await tick();
        const epBack = onScreen();
        check(`${view} view: Endpoint on again while Server stays off brings back the endpoints only`, srv.every((id) => epBack.indexOf(id) < 0) && eps.every((id) => (before.indexOf(id) >= 0) === (epBack.indexOf(id) >= 0)), epBack.join());
        sv.click();
        await tick();
        check(
          `${view} view: both on again: the complete diagram with its saved positions; the YAML, the undo history and the saved layout are unchanged`,
          onScreen().join() === before.join() && !s().isFiltered() && posOf(view) === full[view] && app.exportText() === yaml && md().canUndo() === undo && (q('#filter-hint') as HTMLElement).hidden && ep.checked && sv.checked && /^Device types: All/.test(tbtn.textContent || ''),
        );
      }
      // Clear and Select all
      click('[data-view-btn="physical"]');
      tbox('endpoint');
      click('#types-none');
      await tick();
      const cleared = onScreen();
      const clearedText = tbtn.textContent || '';
      click('#types-all');
      await tick();
      check(
        'Clear hides every device ("Device types: 0 of N", every box unchecked); Select all brings back the complete diagram with its saved positions',
        cleared.length === 0 && new RegExp(`^Device types: 0 of ${used.length}`).test(clearedText) && !s().isFiltered() && posOf('physical') === full.physical && Array.prototype.every.call(doc.querySelectorAll('#types-list input'), (b: HTMLInputElement) => b.checked),
        clearedText,
      );
      tpanel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      // combined with the Devices selection
      const btn = q('#devices-btn') as HTMLButtonElement;
      // (the hypervisor among the example's servers)
      const hv = m.devices.filter((d) => d.type === 'server' && !!d.hypervisor).map((d) => d.id)[0];
      const pick = ['edge', eps[0], hv];
      app.setDevices(pick);
      await tick();
      const subsetPos = posOf('physical');
      sv.click();
      await tick();
      tpanel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      btn.click();
      await tick();
      const row = q(`#devices-list [data-device-row="${hv}"]`);
      const total = m.devices.length;
      check(
        'with a device selection, Server off narrows it: the selected server leaves the diagram, the selection itself is kept (its row stays checked and says "hidden: type Hypervisor server off": it is a hypervisor), and the counts say what is shown',
        onScreen().join() === ['edge', eps[0]].sort().join() && s().selectedDevices().size === 3 && new RegExp(`Devices: 2 of ${total}`).test(btn.textContent || '') && !!row && row.classList.contains('type-hidden') && /hidden: type Hypervisor server off/.test(row.textContent || '') &&
          (row.querySelector('input') as HTMLInputElement).checked && new RegExp(`showing 2 of ${total} devices`).test(q('#status')!.textContent || ''),
        `${onScreen().join()} ${btn.textContent}`,
      );
      (q('#devices-panel') as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      ep.click();
      await tick();
      check('… Endpoint off as well leaves only the selected router', onScreen().join() === 'edge' && s().selectedDevices().size === 3);
      ep.click();
      sv.click();
      await tick();
      tpanel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      btn.click();
      await tick();
      check(
        '… both on again: exactly the previous selection, with its devices where they were; the saved layout is untouched',
        onScreen().join() === pick.slice().sort().join() && posOf('physical') === subsetPos && s().selectedDevices().size === 3 && app.exportText() === yaml && !md().dirty && !(row && (q(`#devices-list [data-device-row="${srv[0]}"]`) as HTMLElement).classList.contains('type-hidden')),
      );
      (q('#devices-panel') as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      app.setDevices(m.devices.map((d) => d.id));
      check('Select all brings back the complete diagram', !s().isFiltered() && posOf('physical') === full.physical);
      // a model with Layer 2 and Layer 3 switches: Switch with two sub-entries
      app.loadExampleNamed('protocol-simulation.yaml');
      await tick();
      const pm = s().model;
      const l2 = pm.devices.filter((d) => d.type === 'switch' && !d.layer3).map((d) => d.id);
      const l3 = pm.devices.filter((d) => d.type === 'switch' && d.layer3).map((d) => d.id);
      const sw = tbox('switch:l2 switch:l3');
      const sub2 = q('#types-list [data-type-row="switch:l2"]') as HTMLElement;
      const sub3 = q('#types-list [data-type-row="switch:l3"]') as HTMLElement;
      const subsOk = !!sw && !!sub2 && !!sub3 && sub2.classList.contains('tp-sub') && /Layer 2/.test(sub2.textContent || '') && (sub2.querySelector('.tp-count') as HTMLElement).textContent === String(l2.length) &&
        (q('#types-list [data-type-row="switch"] .tp-count') as HTMLElement).textContent === String(l2.length + l3.length);
      (sub2.querySelector('input') as HTMLInputElement).click();
      await tick();
      const shown = s().shownDevices();
      check(
        'Switch is one entry with Layer 2 and Layer 3 under it when the model has both: Layer 2 off hides only the Layer 2 switches, and Switch shows a mixed state',
        subsOk && l2.length > 0 && l3.length > 0 && l2.every((id) => !shown.has(id)) && l3.every((id) => shown.has(id)) && tbox('switch:l2 switch:l3').indeterminate && /off: Layer 2 switch/.test(tbtn.getAttribute('aria-label') || ''),
      );
      tbox('switch:l2 switch:l3').click();
      await tick();
      check('… checking Switch shows both kinds again', !s().isFiltered() && !tbox('switch:l2 switch:l3').indeterminate && tbox('switch:l2').checked);
      tpanel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    }

    // ------------------------ sizing and readability: long and multi-line labels
    {
      app.loadExampleNamed('long-labels.yaml');
      const m = app.session!.model;
      click('[data-view-btn="physical"]');
      const lines = (ref: string, cls: string): string[] => {
        const t = q(`#viewport g[data-ref="${ref}"] text.${cls}`);
        if (!t) return [];
        const spans = t.querySelectorAll('tspan');
        return spans.length ? (Array.prototype.map.call(spans, (x: Element) => x.textContent) as string[]) : [t.textContent || ''];
      };
      const boxH = (ref: string): number => (q(`#viewport g[data-ref="${ref}"] .dev-box`) as unknown as SVGGraphicsElement).getBBox().height;
      check(
        'a device label with line breaks is drawn as those lines; a long label wraps; a long word is broken; nothing is cut',
        lines('device:core-a', 'dev-label').join('|') === 'core-a|Core switch A|(rack 12, U30-U34)' &&
          lines('device:fw', 'dev-label').length >= 3 && lines('device:fw', 'dev-label').join(' ') === m.index.devices.get('fw')!.label &&
          lines('device:storage', 'dev-label').length >= 2 && lines('device:storage', 'dev-label').join('') === m.index.devices.get('storage')!.label &&
          lines('group:dc', 'group-title').join(' ') === m.index.groups.get('dc')!.label,
        JSON.stringify([lines('device:core-a', 'dev-label'), lines('device:fw', 'dev-label'), lines('device:storage', 'dev-label'), lines('group:dc', 'group-title')]),
      );
      // the label part of a box grows with its lines; the entries with the interfaces' addresses come on top of that
      const labelH = (ref: string): number => (q(`#viewport g[data-ref="${ref}"] .dev-label`) as unknown as SVGGraphicsElement).getBBox().height;
      check(
        'boxes differ in size with their text (one-letter label < three lines < long wrapped label), each grown around its label',
        labelH('device:srv') < labelH('device:core-a') && labelH('device:core-a') < labelH('device:fw') && ['device:srv', 'device:core-a', 'device:fw'].every((r) => boxH(r) > labelH(r) + 12),
        [labelH('device:srv'), labelH('device:core-a'), labelH('device:fw')].map(Math.round).join(' '),
      );
      const straight = count('.cable.straight');
      const peerD = ['peer-1', 'peer-2', 'peer-3'].map((id) => (q(`#viewport g.cable[data-ref="link:${id}"] .cable-line`) as Element).getAttribute('d') || '');
      check(
        'three cables between the same two devices are parallel straight lines, each with its own label on it',
        peerD.every((d) => /^M[-0-9.]+ ([-0-9.]+)L[-0-9.]+ \1$/.test(d)) && new Set(peerD).size === 3 && straight >= 5 &&
          ['100G · peer link 1', '100G · peer link 2', '100G · keepalive'].every((t) => Array.prototype.some.call(doc.querySelectorAll('#viewport text.link-label'), (e: Element) => e.textContent === t)),
        peerD.join(' | ') + ' straight: ' + straight,
      );
      const physSvg = app.exportSvg();
      click('[data-view-btn="logical"]');
      const pillText = (id: string): string => {
        const t = q(`#viewport g.pill[data-ref="relation:${id}"] text`);
        if (!t) return '';
        const spans = t.querySelectorAll('tspan');
        return spans.length ? (Array.prototype.map.call(spans, (x: Element) => x.textContent) as string[]).join(' ') : t.textContent || '';
      };
      const pillRect = (id: string): DOMRect => (q(`#viewport g.pill[data-ref="relation:${id}"] .pill-box`) as Element).getBoundingClientRect();
      const four = ['ipsec-br', 'gre-br', 'bgp-br', 'bfd-br', 'syslog-br'];
      const apart = four.every((a, i) => four.slice(i + 1).every((b) => {
        const ra = pillRect(a);
        const rb = pillRect(b);
        return ra.right <= rb.left || rb.right <= ra.left || ra.bottom <= rb.top || rb.bottom <= ra.top;
      }));
      check(
        'five labelled lanes between the same two devices: five labels, each complete, at its own place; a nested relation is named in its carrier\'s label, a carrier on other ports in the label of what it carries',
        apart && pillText('ipsec-br') === 'IPsec · IKEv2 site-to-site with certificate authentication' && pillText('gre-br') === 'GRE · primary › OSPF · area 0.0.0.10 (over IPsec)' &&
          pillText('bgp-br') === 'eBGP · AS 65010 ↔ AS 65020' && pillText('bfd-br') === 'BFD · 300 ms × 3' && pillText('syslog-br') === 'Syslog · audit log' && !q('#viewport g.pill[data-ref="relation:ospf-br"]'),
        four.map(pillText).join(' | '),
      );
      const netLines = lines('network:servers', 'net-sub').join(' ');
      check('a network shows its one prefix and its VLAN', netLines === 'VLAN 10 · 10.10.0.0/24' && lines('network:servers-v6', 'net-sub').join(' ').indexOf('2001:db8:10::/64') >= 0, netLines);
      // the standalone SVG files: same full text, measured on their own
      const logSvg = app.exportSvg();
      const exported = (text: string): { full: boolean; problems: string[] } => {
        const parsed = new DOMParser().parseFromString(text, 'image/svg+xml').documentElement;
        const holder = doc.createElement('div');
        // off screen at its natural size (scaled down to nothing, text metrics become meaningless)
        holder.setAttribute('style', 'position:absolute;left:-30000px;top:0;width:6000px;height:6000px;visibility:hidden');
        parsed.setAttribute('id', 'export-canvas');
        holder.id = 'export-probe';
        holder.appendChild(doc.importNode(parsed, true));
        doc.body.appendChild(holder);
        const all = (holder.textContent || '').replace(/\s+/g, '');
        const full = m.devices.every((d) => all.indexOf(d.label.replace(/\s+/g, '')) >= 0);
        const problems = drawnProblems('#export-probe #viewport');
        doc.body.removeChild(holder);
        return { full, problems };
      };
      const ep = exported(physSvg);
      const el2 = exported(logSvg);
      check('SVG exports of both views contain every label in full, inside its box, without overlapping labels', ep.full && el2.full && !ep.problems.length && !el2.problems.length && /peer link 2/.test(physSvg) && /certificate/.test(logSvg) && !/…</.test(physSvg + logSvg), ep.problems.concat(el2.problems).slice(0, 5).join('; '));
      // Auto-arrange is a function of the model: drag, select, arrange -> the picture before the drag
      const snapshot = (): string => new XMLSerializer().serializeToString(q('#viewport') as Element);
      const before = snapshot();
      const d = app.mdoc as ModelDoc;
      d.movePositions('logical', new Map([['fw', { x: 2222, y: -1111 }]]), 'Move fw');
      (app as unknown as { afterEdit(n?: string): void }).afterEdit();
      app.select('device:br-rtr');
      const dragged = snapshot() !== before && status('logical') === 'manual';
      app.select(null);
      click('#btn-arrange-default');
      await answerDialog('arrange');
      const again = snapshot() === before && status('logical') === 'auto';
      const undoAfter = d.canUndo();
      click('#btn-arrange-default');
      doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
      await tick(10);
      check('after dragging and selecting, Auto-arrange gives exactly the same picture (positions, routes, label places); then the button is disabled and A moves nothing and asks nothing', dragged && again && arrangeLook() === 'done' && !q('#modal[open]') && snapshot() === before && d.canUndo() === undoAfter, `${dragged} ${again} ${arrangeLook()}`);
      // a label typed with a line break in the editor
      app.select('device:srv');
      await setField('#side-body textarea[data-p=\'["devices",3,"label"]\']', 'srv-01\nhypervisor');
      check('typing a line break into a device label gives two lines in the diagram and a block scalar in the YAML', lines('device:srv', 'dev-label').join('|') === 'srv-01|hypervisor' && /label: \|-\n {6}srv-01\n {6}hypervisor\n/.test(app.exportText()) && !drawnProblems().length, lines('device:srv', 'dev-label').join('|'));
      (app.mdoc as ModelDoc).markSaved();
    }

    // ---------------------------------------------------- auto-arrange
    {
      const rects = (): string => {
        const out: string[] = [];
        doc.querySelectorAll('#viewport g.node[data-ref]').forEach((g) => {
          const r = g.querySelector('rect');
          if (r) out.push(`${g.getAttribute('data-ref')}@${r.getAttribute('x')},${r.getAttribute('y')}`);
        });
        return out.sort().join(' ');
      };
      const wanIdx = EXAMPLES.findIndex((e) => /enterprise-wan/.test(e.name));
      app.loadExampleNamed('enterprise-wan.yaml');
      click('[data-view-btn="physical"]');
      const physBefore = rects();
      {
        // groups are placed by their cabling: the providers between the Internet above and the HQ routers below
        const top = (sel: string): DOMRect => (q('#viewport ' + sel) as Element).getBoundingClientRect();
        const prov = top('g.group[data-ref="group:providers"] .group-box');
        const hq = top('g.group[data-ref="group:hq"] .group-box');
        const inet = top('g.device[data-ref="device:inet"] .dev-box');
        const pe1 = top('g.device[data-ref="device:isp1-pe"] .dev-box');
        const r1 = top('g.device[data-ref="device:hq-rtr1"] .dev-box');
        check(
          'Auto-arrange places the provider group by its cables: under the Internet, above the HQ routers it feeds, and over them',
          inet.bottom < prov.top && prov.bottom < hq.top && pe1.left + pe1.width / 2 > hq.left && pe1.left + pe1.width / 2 < hq.right && Math.abs(pe1.left - r1.left) < hq.width / 3 && !drawnProblems().length,
          JSON.stringify([Math.round(inet.bottom), Math.round(prov.top), Math.round(prov.bottom), Math.round(hq.top)]),
        );
      }
      click('[data-view-btn="logical"]');
      const logBefore = rects();
      check('loading a file does not store positions or mark it changed; status "Auto-arranged"', !(app.mdoc as ModelDoc).hasStoredLayout('physical') && !(app.mdoc as ModelDoc).dirty && status('physical') === 'auto' && status('logical') === 'auto');
      const ad = app.mdoc as ModelDoc;
      /** the positions shown in a view, and the view's part of the layout section */
      const viewState = (v: 'physical' | 'logical'): string => JSON.stringify([Array.from(ad.displayedPositions(v).entries()), Array.from(ad.result.model!.layout[v].entries()), Array.from(ad.result.model!.layout.manual[v])]);
      {
        // a freshly loaded model already shows the auto-arranged layout in both views: nothing to arrange
        const undoLabel = ad.canUndo();
        const press = async (): Promise<void> => {
          click('#btn-arrange-default');
          doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
          await tick(10);
        };
        const logicalDone = shows('logical', 'auto');
        await press();
        click('[data-view-btn="physical"]');
        const physicalDone = shows('physical', 'auto');
        await press();
        click('[data-view-btn="logical"]');
        check(
          'a freshly loaded model: Auto-arrange is disabled with the check mark in the logical and the physical view; a click or A changes nothing (no dialog, nothing stored, no undo step)',
          logicalDone && physicalDone && !q('#modal[open]') && !ad.hasStoredLayout('logical') && !ad.hasStoredLayout('physical') && ad.canUndo() === undoLabel && rects() === logBefore && !ad.dirty,
          JSON.stringify(shown()) + ' ' + arrangeLook(),
        );
      }
      // manual move, then arrange restores the deterministic positions; undo brings the manual one back
      ad.movePositions('logical', new Map([['hq-fw', { x: 4321, y: 1234 }]]), 'Move hq-fw');
      app.mdoc && app.select(null);
      (app as unknown as { afterEdit(n?: string): void }).afterEdit();
      const moved = rects();
      check('a manual move changes only that node', moved !== logBefore && moved.split(' ').filter((x, i) => x !== logBefore.split(' ')[i]).every((x) => /device:hq-fw|iface:hq-fw/.test(x)));
      check('status after a logical move: Logical "Manually adjusted", Physical unchanged', status('logical') === 'manual' && status('physical') === 'auto');
      {
        // the views are tracked independently; the button follows the view on screen, and switching moves nothing
        const inLogical = shows('logical', 'manual');
        click('[data-view-btn="physical"]');
        const inPhysical = shows('physical', 'auto');
        click('[data-view-btn="logical"]');
        check('the button follows the shown view (logical: manually adjusted, physical: matches); switching views rearranges nothing', inLogical && inPhysical && shows('logical', 'manual') && rects() === moved, JSON.stringify(shown()));
      }
      // returning the node to its calculated position counts as auto-arranged again (derived, not a flag)
      ad.movePositions('logical', new Map([['hq-fw', ad.autoLayout('logical').get('hq-fw')!]]), 'Move hq-fw back');
      (app as unknown as { afterEdit(n?: string): void }).afterEdit();
      check('moving the node back to its calculated position shows "Auto-arranged"', status('logical') === 'auto' && rects() === logBefore);
      doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
      check('undo of that shows "Manually adjusted" again', status('logical') === 'manual' && rects() === moved);
      {
        // positions set by hand are only replaced after a confirmation that says what changes
        const physState = viewState('physical');
        const logState = viewState('logical');
        const textBefore = app.exportText();
        const undoBefore = ad.canUndo();
        click('#btn-arrange-default');
        await tick(10);
        const asked = q('#modal[open]') ? q('#modal')!.textContent || '' : '';
        check(
          'Auto-arrange asks before replacing manual positions and explains what changes (which objects, this view only, undo)',
          /Replace manual positions in the logical view\?/.test(asked) && /1 object was positioned by hand in the logical view: hq-fw/.test(asked) && /physical view is not changed/.test(asked) && /Ctrl\+Z/.test(asked) &&
            !q('#modal [data-value="both"]') && !!q('#modal [data-value="cancel"]') && !!q('#modal [data-value="arrange"]'),
          asked,
        );
        await answerDialog('cancel');
        check(
          'Cancel leaves both views untouched (positions, stored layout, YAML, undo history, status)',
          rects() === moved && viewState('logical') === logState && viewState('physical') === physState && app.exportText() === textBefore && ad.canUndo() === undoBefore && status('logical') === 'manual' && status('physical') === 'auto',
        );
        click('#btn-arrange-default');
        await answerDialog('arrange');
        check('after confirming, Auto-arrange ignores manual positions (same result as before the move)', rects() === logBefore && status('logical') === 'auto');
        check('… and the other view is exactly as it was', viewState('physical') === physState);
      }
      doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
      check('undo restores the manual position', rects() === moved && status('logical') === 'manual');
      doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'y', ctrlKey: true, bubbles: true }));
      check('redo: "Auto-arranged" again', status('logical') === 'auto' && shows('logical', 'auto'));
      // export -> reload: identical positions in both views
      const exported = app.exportText();
      app.loadText(exported, 'arranged.yaml', 'file');
      click('[data-view-btn="logical"]');
      const logReload = rects();
      click('[data-view-btn="physical"]');
      check('arrange -> export -> reload keeps every position (both views)', logReload === logBefore && rects() === physBefore && !(app.mdoc as ModelDoc).dirty);
      check('status after export -> reload: both "Auto-arranged"', status('physical') === 'auto' && status('logical') === 'auto');
      {
        // a manual adjustment survives export -> reload, and a model edit is not a manual adjustment
        const md = app.mdoc as ModelDoc;
        md.movePositions('physical', new Map([['hq-log', { x: -700, y: 40 }]]), 'Move hq-log');
        app.loadText(md.exportText(), 'manual.yaml', 'file');
        check('status after exporting and reloading a manually adjusted layout: Physical "Manually adjusted"', status('physical') === 'manual' && status('logical') === 'auto' && shows('physical', 'manual'), JSON.stringify(shown()));
        const re = app.mdoc as ModelDoc;
        re.arrange(['physical', 'logical']);
        re.addEntity('device', [['id', strNode('hq-spare')], ['type', strNode('switch')], ['group', strNode('hq-core')]]);
        (app as unknown as { afterEdit(n?: string): void }).afterEdit();
        check('a model edit is not reported as a manual adjustment ("Edited since arranged")', status('physical') === 'edited' && status('logical') === 'edited' && shown().st === 'edited' && shown().current === '' && arrangeLook() === 'todo' && /no longer matches an Auto-arrange option/.test(shown().desc), JSON.stringify(shown()) + ' ' + arrangeLook());
        re.markSaved();
      }
      // an equivalent file with every list reversed arranges identically
      const shuffled = ModelDoc.fromText(EXAMPLES[wanIdx].text, 'shuffled.yaml', 'file').doc as ModelDoc;
      const rev = (n: import('../yaml/parse').YNode): void => {
        if (n.kind === 'seq') {
          n.items.reverse();
          n.items.forEach(rev);
        } else if (n.kind === 'map') {
          const e = Array.from(n.entries.entries()).reverse();
          n.entries = new Map(e);
          e.forEach(([, v]) => rev(v.value));
        }
      };
      rev(shuffled.root);
      // endpoint order of unidirectional relations carries meaning: restore those
      const revText = shuffled.exportText().replace('endpoints: [hq-rtr1, muc-rtr]', 'endpoints: [muc-rtr, hq-rtr1]').replace('endpoints: ["hq-log:eno1", hq-fw]', 'endpoints: [hq-fw, "hq-log:eno1"]');
      check('reversed file keeps the direction of unidirectional relations', /endpoints: \[muc-rtr, hq-rtr1\]/.test(revText) && /endpoints: \[hq-fw, "hq-log:eno1"\]/.test(revText));
      app.loadText(revText, 'reversed.yaml', 'file');
      const rd = app.mdoc as ModelDoc;
      rd.arrange(['physical', 'logical']);
      const layoutText = (t: string): string => t.slice(t.indexOf('\nlayout:'));
      // the same model in its original order, with both views arranged
      const straight = ModelDoc.fromText(EXAMPLES[wanIdx].text, 'straight.yaml', 'file').doc as ModelDoc;
      straight.arrange(['physical', 'logical']);
      check('an equivalent file with all lists and keys in reverse order arranges identically', layoutText(rd.exportText()) === layoutText(straight.exportText()) && /\n {2}physical:/.test(layoutText(rd.exportText())));
      rd.markSaved();
      // cross-engine determinism: metro-ring-arranged.yaml was computed in Node when the app was built
      const src = exampleNamed('metro-ring.yaml');
      const ref = FIXTURES.find((e) => e.name === 'metro-ring-arranged.yaml');
      if (src && ref) {
        const md = ModelDoc.fromText(src.text, 'metro-ring.yaml', 'file').doc as ModelDoc;
        md.arrange(['physical', 'logical']);
        check('this browser computes exactly the positions that were computed at build time (metro-ring-arranged.yaml)', layoutText(md.exportText()) === layoutText(ref.text));
      }
    }

    // ---------------------------------------- editor: create a new model
    click('#btn-new');
    await tick();
    const d0 = app.mdoc as ModelDoc;
    check(
      'New creates an empty, valid model: nothing is chosen for the user',
      !!d0 && d0.origin === 'new' && d0.valid && !d0.dirty && d0.exportText() === 'netatlas: 1\ntitle: New network\n' && !!q('#side-body .hint-empty'),
      d0 ? d0.exportText() : '',
    );
    check('status of a new model: both views "Auto-arranged"', status('physical') === 'auto' && status('logical') === 'auto' && shown().st === 'auto' && AUTO_RE.test(shown().desc));
    // the first device: no type preselected, and nothing saved for it
    click('#outline [data-act="add-entity"][data-kind="device"]');
    await tick();
    const devType = '#side-body select[data-p=\'["devices",0,"type"]\']';
    {
      const sel = q(devType) as HTMLSelectElement | null;
      const dn = app.mdoc as ModelDoc;
      check(
        'a new device has no type: the field reads "Select device type" and no type is saved or drawn',
        !!sel && sel.value === '' && sel.options[sel.selectedIndex].textContent === 'Select device type' && sel.classList.contains('unset') &&
          !/type:/.test(dn.exportText()) && dn.valid && !!dn.result.model && dn.result.model.devices[0].type === 'generic' && count('g.device .icon-generic') === 1,
        dn.exportText(),
      );
    }
    await setField('#side-body [data-t="id"]', 'router1');
    await setField(devType, 'router');
    {
      const dn = app.mdoc as ModelDoc;
      const sel = q(devType) as HTMLSelectElement | null;
      check(
        'choosing a device type saves exactly that value',
        /- id: router1\n {4}type: router\n/.test(dn.exportText()) && dn.result.model!.devices[0].type === 'router' && !!sel && sel.value === 'router' && !sel.classList.contains('unset') && count('g.device .icon-router') === 1,
        dn.exportText(),
      );
    }
    click('#side-body [data-act="add-logical"][data-kind="loopback"]');
    await tick();
    await setField('#side-body [data-t="list-append"][data-p=\'["devices",0,"logical_interfaces",0,"ip"]\']', '10.255.0.1/32');
    click('[data-view-btn="logical"]');
    check(
      'new model: the loopback is a logical interface of type loopback and is drawn as a chip in the logical view',
      count('.loop-chip') === 1 && (app.mdoc as ModelDoc).valid && /logical_interfaces:\n {6}- \{id: lo0, type: loopback, ip: \[10\.255\.0\.1\/32\]\}/.test(app.exportText()) && !/\n {4}interfaces:|loopbacks:/.test(app.exportText()),
      app.exportText(),
    );
    check(
      'devices have no vendor, model or management-address field (their role is a field of its own); a router has a Protocols section; its router ID and AS number appear only with a protocol that uses them',
      !!q(`#side-body [data-p='["devices",0,"role"]']`) && ['vendor', 'model', 'mgmt'].every((k) => !q(`#side-body [data-p='["devices",0,"${k}"]']`)) && !/Router ID \(loopback\)|Vendor|Management address/.test(q('#side-body')!.textContent || '') &&
        !!q('#side-body [data-group="protocols"] select[data-t="enable-service"]') && !q(`#side-body [data-p='["devices",0,"router_id"]']`) && !q(`#side-body [data-p='["devices",0,"asn"]']`),
    );

    click('#outline [data-act="add-entity"][data-kind="device"]');
    await tick();
    check('Add device selects it in the inspector', (q('#side-body [data-t="id"]') as HTMLInputElement | null)?.value === 'device1');
    await setField('#side-body [data-t="id"]', 'edge2');
    // type a label without committing it, then press "+ Loopback" with the pointer
    const lbl = q('#side-body [data-p=\'["devices",1,"label"]\']') as HTMLInputElement;
    lbl.focus();
    lbl.value = 'Edge router 2';
    const addLoopBtn = q('#side-body [data-act="add-logical"][data-kind="loopback"]') as HTMLElement;
    addLoopBtn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerId: 3 }));
    addLoopBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    await tick(10);
    check(
      'typing, then clicking an editor button keeps the typed text and performs the action',
      (app.mdoc as ModelDoc).text(['devices', 1, 'label']) === 'Edge router 2' && (app.mdoc as ModelDoc).interfaceIds(1).length === 1,
      JSON.stringify([(app.mdoc as ModelDoc).text(['devices', 1, 'label']), (app.mdoc as ModelDoc).interfaceIds(1)]),
    );
    const appendSel = '#side-body [data-t="list-append"][data-p=\'["devices",1,"logical_interfaces",0,"ip"]\']';
    await setField(appendSel, '10.255.0.2/32');
    await setField(appendSel, '2001:db8:ffff::2/128');
    await setField(appendSel, '10.255.0.3');
    const errText = Array.prototype.map.call(doc.querySelectorAll('#side-body details.card .field-err'), (e: Element) => e.textContent).join(' | ');
    check('invalid loopback address is reported next to the field', /needs a prefix length/.test(errText) && !(app.mdoc as ModelDoc).valid, errText);
    await setField('#side-body [data-t="list-item"][data-p=\'["devices",1,"logical_interfaces",0,"ip",2]\']', '10.255.0.3/32');
    await setField('#side-body [data-p=\'["devices",1,"logical_interfaces",0,"label"]\']', 'Router ID');
    click('#side-body [data-act="add-logical"][data-kind="loopback"]');
    await tick();
    await setField('#side-body [data-t="list-append"][data-p=\'["devices",1,"logical_interfaces",1,"ip"]\']', 'fd00::77/128');
    const dA = app.mdoc as ModelDoc;
    const loops = dA.result.model ? dA.result.model.index.devices.get('edge2')!.logical.filter((x) => x.type === 'loopback') : [];
    check('two loopbacks with IPv4 + IPv6 addresses added and valid', dA.valid && loops.length === 2 && loops[0].addresses.length === 3 && loops[1].addresses[0] === 'fd00::77/128', JSON.stringify(dA.errors.map((e) => e.message)));
    check('loopbacks appear in the diagram right away', count('[data-ref="iface:edge2:lo0"]') === 1 && count('[data-ref="iface:edge2:lo1"]') === 1);

    // interfaces + cable + tunnel between the loopbacks
    click('#side-body [data-act="add-iface"]');
    await tick();
    click('#outline [data-act="select"][data-kind="device"][data-index="0"]');
    await tick();
    click('#side-body [data-act="add-iface"]');
    await tick();
    click('#outline [data-act="add-entity"][data-kind="link"]');
    await tick();
    await setField('#side-body select[data-t="ep-dev"][data-p=\'["links",0,"a"]\']', 'router1');
    await setField('#side-body select[data-t="ep-if"][data-p=\'["links",0,"a"]\']', 'eth0');
    await setField('#side-body select[data-t="ep-dev"][data-p=\'["links",0,"b"]\']', 'edge2');
    await setField('#side-body select[data-t="ep-if"][data-p=\'["links",0,"b"]\']', 'eth0');
    click('[data-view-btn="physical"]');
    check('link created in the editor is drawn as a cable', count('.cable') === 1 && (app.mdoc as ModelDoc).valid, JSON.stringify((app.mdoc as ModelDoc).errors.map((e) => e.message)));

    // ----------------- physical and logical interfaces, and what a logical interface is associated with
    {
      const selectDev = async (i: number): Promise<void> => {
        click(`#outline [data-act="select"][data-kind="device"][data-index="${i}"]`);
        await tick();
      };
      await selectDev(0);
      const dh = (): ModelDoc => app.mdoc as ModelDoc;
      const r1 = (): Device => dh().result.model!.index.devices.get('router1')!;
      const lg = (k: number): string => `["devices",0,"logical_interfaces",${k}]`;
      const card = (p: string): string => `#side-body details[data-card='${p}']`;
      const field = (k: number, key: string): string => `#side-body [data-p='["devices",0,"logical_interfaces",${k},"${key}"]']`;
      const labels = (p: string): string => (Array.prototype.map.call(doc.querySelectorAll(card(p) + ' > .field > label'), (e: Element) => (e.textContent || '').trim()) as string[]).join('|');
      const typeText = q(card('["devices",0,"interfaces",0]') + ' > [data-iface-type="physical"]');
      check(
        'a physical interface has no type to select: its type is read-only text "Physical"',
        !!typeText && /Physical/.test(typeText.textContent || '') && !typeText.querySelector('input, select, textarea') && !q(`#side-body [data-p='["devices",0,"interfaces",0,"type"]']`) && !/type: physical/.test(app.exportText()),
        typeText ? typeText.textContent || '' : 'no type text',
      );
      const loopSel = q(`#side-body select[data-t="logical-type"][data-p='["devices",0,"logical_interfaces",0,"type"]']`) as HTMLSelectElement | null;
      const typeOptions = loopSel ? (Array.prototype.map.call(loopSel.options, (o: HTMLOptionElement) => o.value + '=' + o.textContent) as string[]).join() : '';
      check(
        'interfaces are listed in two categories, Physical and Logical; a logical interface\'s type is Loopback, Virtual or Tunnel',
        !!q('#side-body [data-list="interfaces"] ' + `details[data-card='["devices",0,"interfaces",0]']`) && !!q('#side-body [data-list="logical"] ' + `details[data-card='${lg(0)}']`) && typeOptions === 'loopback=Loopback,virtual=Virtual,tunnel=Tunnel' && loopSel!.value === 'loopback' &&
          /Physical interfaces \(1\)/.test(q('#side-body [data-list="interfaces"] h4')!.textContent || '') && /Logical interfaces \(1\)/.test(q('#side-body [data-list="logical"] h4')!.textContent || '') &&
          !q('#side-body [data-act="add-child"]') && !/Child interfaces|Parent/.test(q('#side-body')!.textContent || ''),
        typeOptions,
      );
      check('a loopback has no parent, member or tunnel fields', !/Member ports|Bridge ports|Tunnel source|Tunnel destination/.test(labels(lg(0))) && /Addresses/.test(labels(lg(0))), labels(lg(0)));

      // an aggregate: a virtual interface that names several member ports
      click('#side-body [data-act="add-iface"]');
      await tick();
      click('#side-body [data-act="add-logical"][data-kind="virtual"]');
      await tick();
      const memberSel = `#side-body select[data-t="member-append"][data-p='["devices",0,"logical_interfaces",1,"members"]']`;
      const offered = (): string => (Array.prototype.map.call((q(memberSel) as HTMLSelectElement).options, (o: HTMLOptionElement) => o.value) as string[]).join();
      const before = offered();
      await setField(memberSel, 'eth1');
      await setField(memberSel, 'eth0');
      const chips = (): string => (Array.prototype.map.call(doc.querySelectorAll(card(lg(1)) + ' [data-member]'), (e: Element) => e.getAttribute('data-member')) as string[]).join();
      check(
        'a virtual interface can reference several member ports, picked from the device\'s physical interfaces (label "Member ports")',
        before === ',eth0,eth1' && offered() === '' && chips() === 'eth1,eth0' && r1().logical[1].members.join() === 'eth1,eth0' && r1().logical[1].type === 'virtual' && dh().valid &&
          /- \{id: virtual0, type: virtual, members: \[eth1, eth0\]\}/.test(app.exportText()) && /Member ports/.test(labels(lg(1))),
        `${before} / ${offered()} / ${chips()} / ${app.exportText()}`,
      );

      // a VLAN interface: it names its VLAN; the ports carrying its networks come from the link ends (checked below, once there are networks)
      click('#side-body [data-act="add-logical"][data-kind="virtual"]');
      await tick();
      const bridgePorts = card(lg(2)) + ' [data-derived="bridge-ports"]';
      // a virtual interface is not assumed to be a bond or a VLAN interface: until it is one, both are offered and no ports are shown
      const plain = labels(lg(2));
      const noPortsYet = !q(bridgePorts);
      await setField(field(2, 'vlan'), '30');
      check(
        'a VLAN interface names its VLAN; its Bridge ports are derived (read-only: no port of the device carries VLAN 30 yet); no port is entered on the interface',
        /Member ports/.test(plain) && /VLAN ID/.test(plain) && noPortsYet && !!q(bridgePorts) && /No port of this device has VLAN 30/.test((q(bridgePorts)!.textContent || '')) && !q(bridgePorts + ' input') && !/Member ports/.test(labels(lg(2))) &&
          !/VLAN ID|Bridge ports/.test(labels(lg(1))) && /- \{id: virtual1, type: virtual, vlan: 30\}/.test(app.exportText()) && r1().logical[2].members.length === 0 && dh().valid,
        `${plain} / ${labels(lg(2))} / ${labels(lg(1))} / ${q(bridgePorts) ? (q(bridgePorts)!.textContent || '') : 'no Bridge ports'}`,
      );

      // a tunnel: its source is any interface of the device (here a loopback) or an address
      click('#side-body [data-act="add-logical"][data-kind="tunnel"]');
      await tick();
      await setField(field(3, 'source'), 'lo0');
      await setField(field(3, 'destination'), 'edge2:lo0');
      const t = (): Interface => r1().logical[3];
      const viaLoopback = dh().valid && t().type === 'tunnel' && !!t().source && t().source!.iface === 'lo0' && !!t().destination && t().destination!.device === 'edge2' && t().destination!.iface === 'lo0';
      await setField(field(3, 'source'), 'eth7');
      const badSource = (Array.prototype.map.call(doc.querySelectorAll(card(lg(3)) + ' .field-err'), (e: Element) => e.textContent) as string[]).join(' | ');
      await setField(field(3, 'source'), '10.255.0.1');
      const viaAddress = dh().valid && t().source!.address === '10.255.0.1' && t().source!.iface === 'lo0';
      await setField(field(3, 'source'), 'eth0');
      check(
        'a tunnel names its source (a loopback, an address or a port: not only a physical parent) and its destination; an unknown source is an error',
        viaLoopback && viaAddress && /tunnel source "eth7" is neither an IP address nor an interface of "router1"/.test(badSource) && dh().valid && t().source!.iface === 'eth0' && /Tunnel source\|Tunnel destination/.test(labels(lg(3))) &&
          !/Member ports|Bridge ports/.test(labels(lg(3))) && /- \{id: tun0, type: tunnel, source: eth0, destination: edge2:lo0\}/.test(app.exportText()),
        `${viaLoopback} ${viaAddress} ${badSource} ${labels(lg(3))}`,
      );

      // display order is alphabetical; the file keeps the order things were added in
      const shown = (list: string): string => (Array.prototype.map.call(doc.querySelectorAll(`#side-body [data-list="${list}"] > details.card`), (e: Element) => e.getAttribute('data-iface')) as string[]).join();
      const yamlBefore = app.exportText();
      await selectDev(1);
      await selectDev(0);
      check(
        'interfaces are shown alphabetically in both categories while the file keeps its own order; viewing changes nothing',
        shown('logical') === 'lo0,tun0,virtual0,virtual1' && shown('interfaces') === 'eth0,eth1' && r1().logical.map((i) => i.id).join() === 'lo0,virtual0,virtual1,tun0' && app.exportText() === yamlBefore,
        shown('logical'),
      );
      // a cable ends on a physical interface; renaming a port updates the member list that names it
      click('#outline [data-act="select"][data-kind="link"][data-index="0"]');
      await tick();
      const endIfs = (Array.prototype.map.call((q('#side-body select[data-t="ep-if"][data-p=\'["links",0,"a"]\']') as HTMLSelectElement).options, (o: HTMLOptionElement) => o.value) as string[]).join();
      check('a link end offers physical interfaces only', endIfs === ',eth0,eth1', endIfs);
      await selectDev(0);
      await setField(`#side-body [data-t="ifid"][data-p='["devices",0,"interfaces",1,"id"]']`, 'eth9');
      check('renaming a port updates the aggregate that lists it', dh().valid && r1().logical[1].members.join() === 'eth9,eth0' && /members: \[eth9, eth0\]/.test(app.exportText()));
      // selection: a logical interface highlights the ports it uses and their cables
      click('[data-view-btn="physical"]');
      app.select('iface:router1:virtual0');
      const bond = !!q(card(lg(1)) + '[open]') && !!q('#viewport [data-ref="iface:router1:eth0"].hl') && !!q('#viewport [data-ref="link:link1"].hl');
      app.select('iface:router1:tun0');
      const tun = !!q(card(lg(3)) + '[open]') && !!q('#viewport [data-ref="iface:router1:eth0"].hl') && !!q('#viewport [data-ref="link:link1"].hl') && !!q('#viewport [data-ref="device:edge2"].hl');
      check('selecting an aggregate highlights its member ports and their cables; selecting a tunnel its source port, that cable and the destination device', bond && tun, `${bond} ${tun}`);
      app.select(null);
    }
    click('#outline [data-act="add-entity"][data-kind="relation"]');
    await tick();
    {
      const dr = app.mdoc as ModelDoc;
      const inp = q('#side-body [data-p=\'["relations",0,"protocol"]\']') as HTMLInputElement | null;
      const errs = dr.errors.map((e) => e.message).join(' | ');
      const fieldErr = Array.prototype.map.call(doc.querySelectorAll('#side-body .field-err'), (e: Element) => e.textContent).join(' | ');
      check(
        'a new relation has no protocol: empty field with a prompt; missing protocol and endpoints are reported',
        !!inp && inp.value === '' && inp.placeholder === 'Select or type a protocol' && !/protocol:/.test(dr.exportText()) &&
          /missing required key "protocol"/.test(errs) && /at least 2 endpoints/.test(errs) && /protocol/.test(fieldErr) && count('g.rel') === 0,
        errs + ' // ' + fieldErr,
      );
      click('#btn-save-as');
      await tick(10);
      check('the incomplete relation makes export warn explicitly ("Download anyway")', /has errors/.test(q('#modal h2')!.textContent || '') && !!q('#modal [data-value="download"].danger'));
      await answerDialog('cancel');
    }
    await setField('#side-body [data-p=\'["relations",0,"protocol"]\']', 'gre');
    check('choosing a protocol saves exactly that value', /protocol: gre\n/.test((app.mdoc as ModelDoc).exportText()));
    await setField('#side-body select[data-t="ep-append"]', 'router1');
    await setField('#side-body select[data-t="ep-append"]', 'edge2');
    await setField('#side-body select[data-t="ep-if"][data-p=\'["relations",0,"endpoints",0]\']', 'lo0');
    await setField('#side-body select[data-t="ep-if"][data-p=\'["relations",0,"endpoints",1]\']', 'lo0');
    await setField('#side-body select[data-t="over-append"]', 'link1');
    {
      // direction: a two-way switch, bidirectional by default and not written
      const dirBtns = (): HTMLElement[] => Array.prototype.slice.call(doc.querySelectorAll('#side-body .dir-switch [data-act="direction"]'));
      const state = (): string => dirBtns().map((b) => `${b.textContent}:${b.getAttribute('aria-checked')}`).join(',');
      const before = state();
      const ex0 = (app.mdoc as ModelDoc).exportText();
      click('#side-body .dir-switch [data-k="unidirectional"]');
      await tick();
      const one = state();
      const ex1 = (app.mdoc as ModelDoc).exportText();
      click('[data-view-btn="logical"]');
      const arrows = count('.arrow');
      click('[data-view-btn="physical"]');
      click('#outline [data-act="select"][data-kind="relation"][data-index="0"]');
      await tick();
      click('#side-body .dir-switch [data-k="bidirectional"]');
      await tick();
      check(
        'a relation\'s Direction is a switch: Bidirectional (default, nothing written) or Unidirectional (written, drawn with an arrow); back to Bidirectional removes the key',
        before === 'Bidirectional:true,Unidirectional:false' && !/direction|directed/.test(ex0) && one === 'Bidirectional:false,Unidirectional:true' && /\n {4}direction: unidirectional\n/.test(ex1) &&
          arrows === 1 && state() === before && !/direction/.test((app.mdoc as ModelDoc).exportText()) && !!q('#side-body .dir-switch[role="radiogroup"]'),
        `${before} / ${one} / ${arrows} / ${state()}`,
      );
    }
    // protocol-specific attributes, including a nested group
    await setField('#side-body [data-t="g-newkey"][data-p=\'["relations",0,"attrs"]\']', 'key');
    await setField('#side-body [data-t="auto"][data-p=\'["relations",0,"attrs","key"]\']', '42');
    const newTypeSel = q('#side-body [data-p=\'["relations",0,"attrs"]\'][data-t="g-newkey"]')!.parentElement!.querySelector('.g-newtype') as HTMLSelectElement;
    newTypeSel.value = 'map';
    await setField('#side-body [data-t="g-newkey"][data-p=\'["relations",0,"attrs"]\']', 'keepalive');
    await setField('#side-body [data-t="g-newkey"][data-p=\'["relations",0,"attrs","keepalive"]\']', 'interval');
    await setField('#side-body [data-t="auto"][data-p=\'["relations",0,"attrs","keepalive","interval"]\']', '10s');
    click('[data-view-btn="logical"]');
    const dB = app.mdoc as ModelDoc;
    check('GRE tunnel between loopbacks drawn as a tube', count('g.rel.cat-tunnel .tube-outer') === 1 && dB.valid, JSON.stringify(dB.errors.map((e) => e.message)));
    check('edits mark the document dirty', dB.dirty && doc.body.getAttribute('data-dirty') === 'true' && /unsaved/.test(q('#status')!.textContent || ''));

    // ------------------- derived, read-only values: members and interface VLANs
    // an IP network is only its prefixes (and a VLAN); who belongs to it is computed
    click('#outline [data-act="add-entity"][data-kind="network"]');
    await tick();
    const text = (sel: string): string => (q(sel) || { textContent: '' }).textContent || '';
    const readOnly = (sel: string): boolean => !!q(sel) && !q(sel)!.querySelector('input, select, textarea, [data-act]');
    const members = '#side-body [data-derived="members"]';
    const ifVlan = (dev: number, k: number, list = 'interfaces'): string => `#side-body [data-card='["devices",${dev},"${list}",${k}]'] > [data-derived="iface-vlan"]`;
    const selectDevice = async (i: number): Promise<void> => {
      click(`#outline [data-act="select"][data-kind="device"][data-index="${i}"]`);
      await tick();
    };
    const selectNetwork = async (i: number): Promise<void> => {
      click(`#outline [data-act="select"][data-kind="network"][data-index="${i}"]`);
      await tick();
    };
    {
      const dn = app.mdoc as ModelDoc;
      check(
        'a new network is an id only (its required prefix is reported, not invented): no kind, VRF or member fields; the member list is read-only',
        !q('#side-body [data-p=\'["networks",0,"kind"]\']') && !q('#side-body [data-p=\'["networks",0,"vrf"]\']') && !q('#side-body [data-p=\'["networks",0,"members"]\']') &&
          /- id: net1\n/.test(dn.exportText()) && !/kind:|vlan:|members:|cidr:/.test(dn.exportText().slice(dn.exportText().indexOf('networks:'))) && dn.errors.length === 1 && /needs its IP network/.test(dn.errors[0].message) && readOnly(members) && /Members \(0\)/.test(text(members)),
        dn.exportText() + ' // ' + text(members),
      );
      const cidrIn = q('#side-body input[data-t="text"][data-p=\'["networks",0,"cidr"]\']');
      const cidrLabel = cidrIn ? ((cidrIn.closest('.field') as HTMLElement).querySelector('label') as HTMLElement).textContent || '' : '';
      check('a network has one "IP network (CIDR)" text field, not a list', !!cidrIn && cidrLabel === 'IP network (CIDR)' && !q('#side-body [data-t="list-append"][data-p=\'["networks",0,"cidr"]\']') && (app.mdoc as ModelDoc).errors.some((e) => /needs its IP network/.test(e.message)), cidrLabel);
      await setField('#side-body input[data-t="text"][data-p=\'["networks",0,"cidr"]\']', '10.77.0.0/24');
      await setField('#side-body [data-t="int"][data-p=\'["networks",0,"vlan"]\']', '77');
      check('a prefix alone adds no member; it is stored as one value', /Members \(0\)/.test(text(members)) && count('.member') === 0 && /cidr: 10\.77\.0\.0\/24\n {4}vlan: 77\n/.test((app.mdoc as ModelDoc).exportText()), (app.mdoc as ModelDoc).exportText());
      // an address on router1:eth0 makes router1 a member and gives the port the network's VLAN, at once
      await selectDevice(0);
      check('an interface without an address shows no derived network or VLAN (read-only)', readOnly(ifVlan(0, 0)) && /No address/.test(text(ifVlan(0, 0))), text(ifVlan(0, 0)));
      check(
        'interfaces have no editable VLAN, speed or media field',
        !q('#side-body [data-p=\'["devices",0,"interfaces",0,"vlan"]\']') && !q('#side-body [data-p=\'["devices",0,"interfaces",0,"speed"]\']') && !q('#side-body [data-p=\'["devices",0,"interfaces",0,"media"]\']') &&
          !q('#side-body [data-p=\'["devices",0,"logical_interfaces",0,"speed"]\']') && !q('#side-body [data-p=\'["devices",0,"logical_interfaces",3,"speed"]\']'),
      );
      await setField('#side-body [data-t="list-append"][data-p=\'["devices",0,"interfaces",0,"ip"]\']', '10.77.0.1/24');
      check(
        'typing an address updates the interface\'s derived VLAN immediately (VLAN 77 from net1)',
        !!q(ifVlan(0, 0) + ' li[data-vlan="77"]') && /net1 · VLAN 77/.test(text(ifVlan(0, 0))) && readOnly(ifVlan(0, 0)),
        text(ifVlan(0, 0)),
      );
      check('a loopback outside every network derives nothing, and no VLAN is invented', !!q(ifVlan(0, 0, 'logical_interfaces') + ' li[data-vlan="none"]') && /no network contains it/.test(text(ifVlan(0, 0, 'logical_interfaces'))), text(ifVlan(0, 0, 'logical_interfaces')));
      click('[data-view-btn="logical"]');
      check('… and the logical view draws the membership line at once', count('.member') === 1 && count('g.network') === 1, String(count('.member')));
      // the network's prefix decides: a different prefix length on the interface still matches
      await selectDevice(1);
      await setField('#side-body [data-t="list-append"][data-p=\'["devices",1,"interfaces",0,"ip"]\']', '10.77.0.2/16');
      await selectNetwork(0);
      check(
        'the network lists both devices once, with interface and address (own prefix length /16 does not matter)',
        /Members \(2\)/.test(text(members)) && doc.querySelectorAll(members + ' li[data-member]').length === 2 && /eth0 10\.77\.0\.1\/24/.test(text(members)) && /eth0 10\.77\.0\.2\/16/.test(text(members)) && count('.member') === 2,
        text(members),
      );
      // changing the network changes every derived value
      await setField('#side-body [data-t="int"][data-p=\'["networks",0,"vlan"]\']', '78');
      await selectDevice(0);
      check('changing the network\'s VLAN updates the interface immediately (78)', !!q(ifVlan(0, 0) + ' li[data-vlan="78"]'), text(ifVlan(0, 0)));
      // an overlapping network with another VLAN: an explicit ambiguity, nothing chosen
      click('#outline [data-act="add-entity"][data-kind="network"]');
      await tick();
      await setField('#side-body input[data-t="text"][data-p=\'["networks",1,"cidr"]\']', '10.77.0.0/25');
      await setField('#side-body [data-t="int"][data-p=\'["networks",1,"vlan"]\']', '99');
      await selectDevice(0);
      {
        const da = app.mdoc as ModelDoc;
        check(
          'overlapping networks with different VLANs: the interface shows an explicit ambiguity and a warning, no VLAN is picked',
          !!q(ifVlan(0, 0) + ' li[data-vlan="ambiguous"]') && /VLAN 78 \(net1\) or VLAN 99 \(net2\)/.test(text(ifVlan(0, 0))) && da.valid && da.warnings.some((w) => /ambiguous/.test(w.message)),
          text(ifVlan(0, 0)),
        );
      }
      await selectNetwork(1);
      await setField('#side-body input[data-t="text"][data-p=\'["networks",1,"cidr"]\']', '10.99.0.0/24');
      await selectDevice(0);
      check('moving the second network away resolves it again (VLAN 78), and membership follows', !!q(ifVlan(0, 0) + ' li[data-vlan="78"]') && count('.member') === 2, text(ifVlan(0, 0)));
      const ex = (app.mdoc as ModelDoc).exportText();
      check('derived members and interface VLANs are never written to the YAML', !/\n {4}members:|kind:/.test(ex) && (ex.match(/vlan: /g) || []).length === 3 && !/eth0[^\n]*vlan/.test(ex), ex);
    }

    // (the ports' VLANs are tested on the VLAN example, in the section "VLANs on ports" above)

    // export the new model
    click('#btn-save-as');
    await tick(10);
    const dlgText = q('#modal')!.textContent || '';
    check('download dialog explains the export', /downloads location/.test(dlgText) && (q('#dl-name') as HTMLInputElement).value === 'new-network.yaml');
    await answerDialog('download');
    const created = await lastDownload();
    check('new model downloaded as YAML', !!created && created.name === 'new-network.yaml' && !(app.mdoc as ModelDoc).dirty);
    if (created) {
      const re = ModelDoc.fromText(created.text, 'new-network.yaml', 'file');
      const rd = re.doc;
      const rm = rd && rd.result.model;
      check('exported new model reloads identically (valid, same YAML; loopbacks, aggregate, VLAN interface, tunnel + attrs intact)',
        !!rd && rd.valid && rd.exportText() === created.text && !!rm && rm.index.devices.get('edge2')!.logical.map((l) => l.id + ':' + l.type).join() === 'lo0:loopback,lo1:loopback' &&
          rm.index.interfaces.get('edge2:lo0')!.addresses.join(',') === '10.255.0.2/32,2001:db8:ffff::2/128,10.255.0.3/32' && rm.index.interfaces.get('edge2:lo0')!.type === 'loopback' &&
          rm.index.devices.get('router1')!.interfaces.map((i) => `${i.id}:${i.type}`).join() === 'eth0:physical,eth9:physical' &&
          rm.index.devices.get('router1')!.logical.map((i) => `${i.id}:${i.type}:${i.members.join('+')}:${i.vlan || ''}:${i.source ? i.source.iface : ''}>${i.destination ? i.destination.text : ''}`).join() === 'lo0:loopback:::>,virtual0:virtual:eth9+eth0::>,virtual1:virtual::30:>,tun0:tunnel:::eth0>edge2:lo0' &&
          rm.relations[0].attrs.some(([k, v]) => k === 'keepalive.interval' && v === '10s') && /key: 42/.test(created.text),
        created.text);
      check(
        'export → reload: members and interface VLANs are derived again, not stored',
        !!rm && networkMembers(rm, 'net1').map((m) => m.device).join() === 'router1,edge2' && interfaceVlanText(interfaceAddresses(rm, 'router1', 'eth0')) === 'VLAN 78' && !/\n {4}members:|kind:/.test(created.text),
        created.text);
      if (rd) {
        app.loadText(created.text, 'reloaded.yaml', 'file');
        click('[data-view-btn="physical"]');
        const physOk = count('.cable') === 1 && count('.net-warn') === 0;
        click('[data-view-btn="logical"]');
        check('… and both views draw the reloaded file the same way (cable with matching ends; 2 membership lines)', physOk && count('.member') === 2 && count('g.network') === 2, `${count('.member')} member lines, ${count('g.network')} networks`);
      }
    }

    // ------------------------ editor: import → edit → export → reload
    const wanText = exampleNamed('enterprise-wan.yaml')!.text.replace('    label: hq-rtr1\n    type: router\n    group: hq-edge\n', '    label: hq-rtr1\n    type: router\n    group: hq-edge\n    attrs:\n      serial: JN11AB22CD\n      contract: {id: C-77, expires: 2027-01-31}\n');
    const imp = await app.loadFile(new File([wanText], 'acme-wan.yaml'));
    check('imported file opens in the editor', imp.ok && (app.mdoc as ModelDoc).origin === 'file' && (app.mdoc as ModelDoc).valid);
    app.select('device:hq-rtr1');
    await setField('#side-body [data-t="id"]', 'hq-edge-a');
    const renamed = (app.mdoc as ModelDoc).exportText();
    check('renaming a device updates every reference', (app.mdoc as ModelDoc).valid && !/hq-rtr1:|device: hq-rtr1|id: hq-rtr1/.test(renamed) && /label: hq-rtr1/.test(renamed) && (renamed.match(/hq-edge-a/g) || []).length >= 12,
      String((renamed.match(/hq-edge-a/g) || []).length));
    await setField('#side-body [data-p=\'["devices",3,"description"]\']', 'Primary edge router');
    click('#side-body [data-act="add-logical"][data-kind="loopback"]');
    await tick();
    await setField(`#side-body [data-t="list-append"][data-p='["devices",3,"logical_interfaces",2,"ip"]']`, '2001:db8:0:ff::1/128');
    click('#btn-save-as');
    await tick(10);
    check('without a save picker, Save model as… of an imported file offers a downloaded copy under a new name (the opened file is not changed)', /“acme-wan.yaml” on your disk is not changed/.test(q('#modal')!.textContent || '') && (q('#dl-name') as HTMLInputElement).value === 'acme-wan-edited.yaml');
    await answerDialog('download');
    const edited = await lastDownload();
    if (edited) {
      const back = ModelDoc.fromText(edited.text, edited.name, 'file').doc as ModelDoc;
      const bm = back.result.model!;
      check('import → edit → export → reload keeps the edits', back.valid && bm.index.devices.get('hq-edge-a')!.description === 'Primary edge router' && bm.index.devices.get('hq-edge-a')!.logical.map((l) => l.id).join() === 'lo0,st0.10,lo1' && bm.index.interfaces.get('hq-edge-a:lo1')!.addresses[0] === '2001:db8:0:ff::1/128' &&
        bm.index.interfaces.get('hq-edge-a:st0.10')!.source!.iface === 'ge-0/0/0' && bm.index.interfaces.get('hq-edge-a:st0.10')!.destination!.device === 'muc-rtr');
      check('attributes not shown in diagrams survive the round trip', /serial: JN11AB22CD/.test(edited.text) && /contract: \{id: C-77, expires: 2027-01-31\}/.test(edited.text) && /cipher: GCM-AES-XPN-256/.test(edited.text));
      check('comments of the imported file are kept', /# --- Munich: IPsec carries GRE carries OSPF/.test(edited.text) && /^# netatlas example: enterprise WAN/.test(edited.text));
    } else check('import → edit → export → reload keeps the edits', false, 'no download captured');

    // unsaved-change guards
    await setField('#side-body [data-p=\'["devices",3,"description"]\']', 'Primary edge router (MX304)');
    click('#menu-examples [data-example="0"]');
    await tick(10);
    check('replacing a dirty model asks first', !!q('#modal[open]') && /Unsaved changes/.test(q('#modal')!.textContent || ''));
    await answerDialog('cancel');
    check('cancel keeps the edited model', (app.mdoc as ModelDoc).fileName === 'acme-wan.yaml' && (app.mdoc as ModelDoc).dirty);
    const bu = new Event('beforeunload', { cancelable: true });
    (doc.defaultView as Window).dispatchEvent(bu);
    check('closing the page with unsaved changes asks the browser to confirm', bu.defaultPrevented);

    // undo / redo
    doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
    check('Ctrl+Z undoes the last edit', app.mdoc!.result.model!.index.devices.get('hq-edge-a')!.description === 'Primary edge router');
    doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'y', ctrlKey: true, bubbles: true }));
    check('Ctrl+Y redoes it', app.mdoc!.result.model!.index.devices.get('hq-edge-a')!.description === 'Primary edge router (MX304)');

    // broken references: deleting a device others refer to
    app.select('device:muc-rtr');
    click('#side-body [data-act="del-entity"]');
    await tick(10);
    check('delete asks for confirmation and counts references', /references? to it will become invalid/.test(q('#modal')!.textContent || ''));
    await answerDialog('delete');
    const dC = app.mdoc as ModelDoc;
    check('broken references are reported (not silently removed)', !dC.valid && dC.errors.some((e) => /unknown device "muc-rtr"/.test(e.message)) && /muc-rtr/.test(dC.exportText()));
    check('entities with errors are flagged in the outline', doc.querySelectorAll('#outline .ol-badge.err').length > 0);
    click('#btn-save-as');
    await tick(10);
    check('exporting an invalid model warns explicitly', /has errors/.test(q('#modal h2')!.textContent || '') && !!q('#modal [data-value="download"].danger'));
    await answerDialog('cancel');
    doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
    check('undo restores the deleted device', (app.mdoc as ModelDoc).valid);

    // YAML tab: apply text edits, reject broken YAML without losing the model
    click('[data-tab="yaml"]');
    const ta = q('#yaml-src') as HTMLTextAreaElement;
    ta.value = ta.value.replace('title: Enterprise WAN — HQ and two branches over VPN', 'title: ACME WAN (edited as text)');
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    click('[data-tab="legend"]');
    click('[data-tab="yaml"]');
    check('unapplied YAML text survives switching tabs', /edited as text/.test((q('#yaml-src') as HTMLTextAreaElement).value));
    click('[data-yaml="apply"]');
    check('YAML tab edits are applied', app.mdoc!.result.model!.title === 'ACME WAN (edited as text)');
    (q('#yaml-src') as HTMLTextAreaElement).value = 'netatlas: 1\ndevices:\n  - &x {id: a}\n';
    click('[data-yaml="apply"]');
    check('invalid YAML in the text tab is rejected with a line number', /line 3/.test(q('#side-body .field-err')!.textContent || '') && app.mdoc!.result.model!.devices.length > 3);
    click('[data-yaml="revert"]');

    // unknown keys are kept and shown
    const unk = app.loadText('netatlas: 1\ndevices:\n  - id: r1\n    colour: blue\n    logical_interfaces: [{id: lo0, type: loopback, ip: [10.0.0.1/32], weird: {x: 1}}]\n', 'unknown.yaml', 'file');
    app.select('device:r1');
    check('unknown properties are shown in the inspector, not dropped', unk.errors.length > 0 && !!q('#side-body .other') && /colour/.test(app.exportText()) && /weird: \{x: 1\}/.test(app.exportText()));
    click('#side-body [data-act="to-attrs"][data-k="colour"]');
    await tick();
    check('"move into attrs" fixes an unknown property', /attrs:\n\s+colour: blue/.test(app.exportText()));

    // keys that are not part of the format are unknown keys (never read or converted)
    {
      const badFile = app.loadText(
        'netatlas: 1\ngroups:\n  - {id: g1, kind: row}\ndevices:\n  - id: r1\n    vendor: Acme\n    router_id: lo0\n    interfaces: [{id: e0, type: physical, speed: 1G, media: fiber, vlan: 5, ip: 10.0.0.1/24, children: [{id: t0, type: tunnel}]}]\n    loopbacks: [{id: lo0, ip: 10.9.9.9/32}]\nnetworks:\n  - {id: n1, kind: vlan, vrf: red, cidr: 10.0.0.0/24, members: [r1]}\n',
        'unsupported-keys.yaml',
        'file',
      );
      const msgs = badFile.errors.map((e) => e.message).join(' | ');
      check(
        'a file with keys outside the format opens as a draft with one error per key',
        badFile.ok && badFile.errors.length === 11 && ['children', 'loopbacks', 'speed', 'vendor', 'type', 'members'].every((k) => msgs.indexOf(`unknown key "${k}"`) >= 0) && msgs.indexOf('"lo0" is not a router ID') >= 0 &&
          (app.mdoc as ModelDoc).result.model!.devices[0].logical.length === 0 && (app.mdoc as ModelDoc).result.model!.devices[0].interfaces.length === 1 && (app.mdoc as ModelDoc).result.model!.devices[0].interfaces.every((i) => i.type === 'physical') && (app.mdoc as ModelDoc).result.model!.groups[0].kind === 'row' &&
          (app.mdoc as ModelDoc).result.model!.networks[0].vlan === undefined && networkMembers((app.mdoc as ModelDoc).result.model!, 'n1').length === 1,
        msgs,
      );
    }

    // ------------------------------------------ safety / errors / offline
    const evil =
      'netatlas: 1\ntitle: "<img src=x onerror=alert(1)>"\ndevices:\n' +
      '  - id: a\n    label: "<script>alert(1)</script>"\n    interfaces: [e0]\n' +
      '  - id: b\n    label: "<svg onload=alert(1)>"\n    interfaces: [e0]\n' +
      'links:\n  - {id: l1, a: "a:e0", b: "b:e0"}\n';
    const res = app.loadText(evil, 'evil.yaml');
    click('[data-view-btn="physical"]');
    const texts = Array.prototype.map.call(doc.querySelectorAll('#viewport .dev-label'), (e: Element) => e.textContent).join('|');
    app.select('device:a');
    check('hostile labels load and are shown literally', res.ok && texts.indexOf('<script>alert(1)</script>') >= 0, texts);
    check('no injected elements (diagram, outline, inspector)', !doc.querySelector('#viewport img, #viewport script, #viewport foreignObject, #side-body img, #side-body script, #outline img, body > img'));

    const bad = app.loadText('netatlas: 1\ndevices:\n  - &a {id: r1}\n', 'bad.yaml');
    check('YAML syntax errors are rejected before editing, with line number', !bad.ok && bad.errors[0].line === 3 && /anchor/.test(bad.errors[0].message) && (app.mdoc as ModelDoc).fileName === 'evil.yaml');
    check('the rejection is explained in a dialog and the current model is kept', /anchor/.test(q('#modal')!.textContent || ''));
    await answerDialog('ok');
    const bad2 = app.loadText('netatlas: 1\ndevices:\n  - id: r1\nlinks:\n  - {id: l1, a: "r1:eth0", b: r2}\n', 'bad2.yaml');
    check('a file with broken references opens as a draft listing its errors', bad2.ok && bad2.errors.length === 2 && /Problems \(2\)/.test(q('[data-tab="problems"]')!.textContent || ''));

    {
      // after everything above (long forms, every tab, both views, dialogs): the page still fits its window
      const root = doc.documentElement;
      (doc.defaultView as Window).scrollTo(0, 100000);
      const scrolled = (doc.defaultView as Window).scrollY || root.scrollTop || doc.body.scrollTop;
      const st = (q('#status') as HTMLElement).getBoundingClientRect();
      const side = (q('#side') as HTMLElement).getBoundingClientRect();
      check(
        'the application fits the window: the document does not scroll, and the side panel ends at the status bar',
        root.scrollHeight <= root.clientHeight && root.scrollWidth <= root.clientWidth && !scrolled && Math.abs(st.bottom - root.clientHeight) <= 1 && side.bottom <= st.top + 0.5,
        `document ${root.scrollWidth}x${root.scrollHeight} in ${root.clientWidth}x${root.clientHeight}, scrolled ${scrolled}, side ends at ${side.bottom}, status ${st.top}–${st.bottom}`,
      );
    }
    // ------------------------------------------------ Export view as… PNG / SVG: what the pictures contain
    {
      interface Px { w: number; h: number; data: Uint8ClampedArray }
      /** wait for work the browser does outside the page's timers (decoding, encoding), keeping the run's clock going */
      const alive = async <T>(p: Promise<T>): Promise<T> => {
        let settled = false;
        const done = (): void => void (settled = true);
        p.then(done, done);
        for (let n = 0; n < 3000 && !settled; n++) await tick(10);
        return p;
      };
      const be = (b: Uint8Array, at: number): number => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
      /** read a PNG: its signature and header, and its pixels as the browser decodes them */
      const readPng = async (blob: Blob): Promise<{ valid: boolean; w: number; h: number; px: Px }> => {
        const bytes = new Uint8Array(await alive(blob.arrayBuffer()));
        const sig = [137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => bytes[i] === v) && String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]) === 'IHDR';
        // decoded as an image from a data: URL, like any picture in a page
        let bin = '';
        for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode.apply(null, Array.prototype.slice.call(bytes.subarray(i, i + 8192)) as number[]);
        const bmp = new Image();
        await alive(
          new Promise<void>((done, fail) => {
            bmp.onload = () => done();
            bmp.onerror = () => fail(new Error('the PNG cannot be decoded'));
            bmp.src = 'data:image/png;base64,' + btoa(bin);
          }),
        );
        const c = doc.createElement('canvas');
        c.width = bmp.naturalWidth;
        c.height = bmp.naturalHeight;
        const ctx = c.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D;
        ctx.drawImage(bmp, 0, 0);
        return { valid: sig, w: be(bytes, 16), h: be(bytes, 20), px: { w: c.width, h: c.height, data: ctx.getImageData(0, 0, c.width, c.height).data } };
      };
      /** share of the pixels of a rectangle (in pixels) that differ from the colour of the picture's first pixel */
      const ink = (p: Px, x0: number, y0: number, x1: number, y1: number): number => {
        const d = p.data;
        let n = 0;
        let all = 0;
        for (let y = Math.max(0, Math.floor(y0)); y < Math.min(p.h, Math.ceil(y1)); y++)
          for (let x = Math.max(0, Math.floor(x0)); x < Math.min(p.w, Math.ceil(x1)); x++) {
            const i = (y * p.w + x) * 4;
            all++;
            if (Math.abs(d[i] - d[0]) + Math.abs(d[i + 1] - d[1]) + Math.abs(d[i + 2] - d[2]) > 24 || d[i + 3] !== 255) n++;
          }
        return all ? n / all : 0;
      };
      interface Box { x: number; y: number; w: number; h: number }
      /** what an exported SVG contains: size, the legend and Networks boxes (in picture units), its texts */
      const readSvg = (text: string): { w: number; h: number; vb: number[]; legend: Box | null; networks: Box | null; netCount: number; texts: string[]; heading: string; devices: number; content: Box | null } => {
        const root = new DOMParser().parseFromString(text, 'image/svg+xml').documentElement;
        const vb = (root.getAttribute('viewBox') || '').split(' ').map(Number);
        const box = (sel: string): Box | null => {
          const g = root.querySelector(sel);
          const m = g ? /translate\(([-0-9.]+) ([-0-9.]+)\)/.exec(g.getAttribute('transform') || '') : null;
          const r = g ? g.querySelector('rect') : null;
          return m && r ? { x: +m[1] - vb[0], y: +m[2] - vb[1], w: +(r.getAttribute('width') || 0), h: +(r.getAttribute('height') || 0) } : null;
        };
        const nw = root.querySelector('g.svg-networks');
        const texts = (Array.prototype.map.call(root.querySelectorAll('text'), (t: Element) => t.textContent || '') as string[]);
        return { w: +(root.getAttribute('width') || 0), h: +(root.getAttribute('height') || 0), vb, legend: box('g.svg-legend'), networks: box('g.svg-networks'), netCount: nw ? +(nw.getAttribute('data-count') || 0) : -1, texts, heading: nw ? (nw.querySelector('text') as Element).textContent || '' : '', devices: root.querySelectorAll('g.device').length, content: null };
      };
      const within = (b: Box | null, w: number, h: number): boolean => !!b && b.x >= 0 && b.y >= 0 && b.x + b.w <= w + 0.5 && b.y + b.h <= h + 0.5;
      /** export the view on screen in both formats through the menu and compare the two pictures */
      const both = async (base: string, view: string): Promise<{ ok: boolean; why: string; svg: ReturnType<typeof readSvg>; scale: number; png: { w: number; h: number } }> => {
        const why: string[] = [];
        const got: { [fmt: string]: string } = {};
        for (const fmt of ['svg', 'png']) {
          click('#export-btn');
          click('#btn-export-as');
          const had = downloads.length;
          click('#btn-export-' + fmt);
          for (let n = 0; n < 1500 && downloads.length === had; n++) await tick(10);
          const d = downloads.length > had ? downloads[downloads.length - 1] : undefined;
          if (!d || d.name !== `${base}-${view}.${fmt}`) why.push(`${fmt}: downloaded ${d ? d.name : 'nothing'}`);
          got[fmt] = d ? d.name : '';
          if (q('#modal[open]')) {
            why.push(`${fmt}: ${q('#modal')!.textContent}`);
            await answerDialog('ok');
          }
        }
        const svgText = (downloads.filter((d) => d.name === got.svg).pop() || { text: '' }).text;
        const svg = readSvg(svgText);
        const blob = pictures.get(got.png);
        if (!svgText || !blob) return { ok: false, why: why.join('; ') || 'a picture is missing', svg, scale: 0, png: { w: 0, h: 0 } };
        const png = await readPng(blob);
        const scale = pngScale(svg.w, svg.h);
        if (!png.valid) why.push('not a PNG file');
        if (png.w !== Math.round(svg.w * scale) || png.h !== Math.round(svg.h * scale) || png.px.w !== png.w || png.px.h !== png.h) why.push(`PNG is ${png.w}x${png.h}, expected ${svg.w}x${svg.h} at ${scale}`);
        // the whole diagram: the bounds come from what is drawn, not from the part on screen
        const bounds = (app as unknown as { bounds: Box }).bounds;
        if (svg.vb[0] > bounds.x + 0.5 || svg.vb[1] > bounds.y + 0.5 || svg.vb[0] + svg.vb[2] < bounds.x + bounds.w - 0.5 || svg.vb[1] + svg.vb[3] < bounds.y + bounds.h - 0.5) why.push('the picture is smaller than the diagram');
        if (svg.devices !== count('g.device')) why.push(`${svg.devices} of ${count('g.device')} devices`);
        if (/transform=/.test(/<g[^>]*id="viewport"[^>]*>/.exec(svgText)![0])) why.push('the pan/zoom of the screen is in the picture');
        if (svg.texts.some((t) => /…$|\.\.\.$/.test(t))) why.push('shortened text');
        // legend and Networks box: inside the picture, for this view, and drawn in the PNG
        if (!within(svg.legend, svg.w, svg.h)) why.push('legend outside the picture');
        if (!within(svg.networks, svg.w, svg.h)) why.push('Networks box outside the picture');
        if (svg.texts.indexOf(`Legend — ${view} view`) < 0) why.push('no legend for this view');
        if (svg.heading !== `Networks — ${view} view`) why.push('Networks box: ' + svg.heading);
        for (const [name, b] of [['legend', svg.legend], ['Networks box', svg.networks]] as Array<[string, Box | null]>) {
          if (!b) continue;
          const share = ink(png.px, b.x * scale, b.y * scale, (b.x + b.w) * scale, (b.y + b.h) * scale);
          if (share < 0.01) why.push(`${name} is blank in the PNG (${share})`);
        }
        const all = ink(png.px, 0, 0, png.w, png.h);
        if (all < 0.005) why.push(`the PNG is blank (${all})`);
        // margin: the boxes beside the diagram keep a distance to the edge of the picture, so nothing is cut off
        for (const b of [svg.legend, svg.networks]) if (b && (b.x < 8 || b.y < 8 || svg.w - b.x - b.w < 8 || svg.h - b.y - b.h < 8)) why.push('a box touches the edge of the picture');
        // same composition: the downloaded SVG, drawn at the PNG's size, gives the PNG's pixels
        const again = await readPng((await alive(svgToPng(doc, svgText, svg.w, svg.h, getComputedStyle(q('#canvas-wrap') as HTMLElement).backgroundColor))).blob);
        let differ = 0;
        if (again.px.data.length !== png.px.data.length) differ = -1;
        else for (let i = 0; i < png.px.data.length; i += 4) if (Math.abs(png.px.data[i] - again.px.data[i]) + Math.abs(png.px.data[i + 1] - again.px.data[i + 1]) + Math.abs(png.px.data[i + 2] - again.px.data[i + 2]) > 24) differ++;
        if (differ < 0 || differ > (png.w * png.h) / 1000) why.push(`the PNG differs from the SVG in ${differ} pixels`);
        return { ok: !why.length, why: why.join('; '), svg, scale, png: { w: png.w, h: png.h } };
      };

      // enterprise WAN, zoomed in and panned away: the picture is still the whole diagram
      app.mdoc!.markSaved();
      app.loadExampleNamed('enterprise-wan.yaml');
      const res: { [view: string]: Awaited<ReturnType<typeof both>> } = {};
      for (const view of ['physical', 'logical']) {
        click(`[data-view-btn="${view}"]`);
        await tick();
        for (let n = 0; n < 4; n++) click('#zoom-in');
        (q('#canvas') as unknown as Element).dispatchEvent(new WheelEvent('wheel', { deltaX: 400, deltaY: 300, bubbles: true, cancelable: true }));
        res[view] = await both('enterprise-wan', view);
        click('#zoom-fit');
        check(`PNG and SVG of the ${view} view (enterprise WAN, zoomed in): the whole diagram with a margin, full labels, the legend and the Networks box of that view; the PNG is the SVG at ${res[view].scale}× and shows the same picture`, res[view].ok, `${res[view].why} svg ${res[view].svg.w}x${res[view].svg.h} png ${res[view].png.w}x${res[view].png.h}`);
      }
      check(
        'each view exports its own picture: different legends and sizes, the Networks box headed by the view, and interface names only in the physical one',
        res.physical.svg.heading !== res.logical.svg.heading && res.physical.svg.texts.join('|') !== res.logical.svg.texts.join('|') && res.physical.svg.netCount > 0 && res.logical.svg.netCount > 0,
        `${res.physical.svg.heading} (${res.physical.svg.netCount}) / ${res.logical.svg.heading} (${res.logical.svg.netCount})`,
      );
      {
        // a filtered view: the picture is the subset (devices, relations, legend, Networks box), never the hint
        const yaml = app.exportText();
        app.setDevices(['hq-rtr1', 'hq-rtr2', 'hq-fw', 'hq-core1', 'hq-core2', 'isp1-pe', 'inet']);
        const sub: { [view: string]: Awaited<ReturnType<typeof both>> } = {};
        for (const view of ['physical', 'logical']) {
          click(`[data-view-btn="${view}"]`);
          await tick();
          for (let n = 0; n < 3; n++) click('#zoom-in');
          sub[view] = await both('enterprise-wan', view);
          click('#zoom-fit');
        }
        const t = (v: string): string => sub[v].svg.texts.join('|');
        check(
          'PNG and SVG of a filtered view: the whole subset (not the part on screen), its legend and Networks box only, no temporary-positions hint; the YAML is unchanged',
          sub.physical.ok && sub.logical.ok && sub.physical.svg.devices === 7 && sub.logical.svg.devices < 15 &&
            sub.physical.svg.netCount < res.physical.svg.netCount && sub.logical.svg.netCount < res.logical.svg.netCount &&
            !/not saved in YAML|temporary/.test(t('physical') + t('logical')) && !/\|GRE\||\|IPsec\||WireGuard/.test('|' + t('logical') + '|') && /\|iBGP\|/.test('|' + t('logical') + '|') &&
            !/Branch Munich|Hamburg LAN|Munich LAN/.test(t('physical') + t('logical')) && app.exportText() === yaml,
          `${sub.physical.why} / ${sub.logical.why} / devices ${sub.physical.svg.devices}, ${sub.logical.svg.devices} / nets ${sub.physical.svg.netCount}<${res.physical.svg.netCount}, ${sub.logical.svg.netCount}<${res.logical.svg.netCount}`,
        );
        app.setDevices(app.session!.model.devices.map((d) => d.id));
      }
      {
        // view-specific network information: a network that only loopbacks are in belongs to the logical picture alone
        app.loadText(FIXTURES.find((e) => e.name === 'editor-new-network.yaml')!.text, 'editor-new-network.yaml', 'example');
        click('[data-view-btn="physical"]');
        const p = await both('editor-new-network', 'physical');
        click('[data-view-btn="logical"]');
        const l = await both('editor-new-network', 'logical');
        check('the Networks box of each exported picture lists the networks of that view (a loopback-only network only in the logical PNG and SVG)', p.ok && l.ok && l.svg.netCount > p.svg.netCount && l.svg.networks!.h > p.svg.networks!.h, `${p.why} / ${l.why} / ${p.svg.netCount} < ${l.svg.netCount}`);
      }
      {
        // long labels: nothing shortened, nothing cut off
        app.loadExampleNamed('long-labels.yaml');
        for (const view of ['physical', 'logical']) {
          click(`[data-view-btn="${view}"]`);
          const r = await both('long-labels', view);
          const longest = r.svg.texts.reduce((a, t) => Math.max(a, t.length), 0);
          check(`long labels, ${view} view: PNG and SVG carry every label in full, inside the picture`, r.ok && longest > 30, `${r.why} longest text ${longest}`);
        }
      }
      {
        // a large diagram: 96 devices in 8 groups
        const lines = ['netatlas: 1', 'title: Large network with many devices', 'groups:'];
        for (let g = 0; g < 8; g++) lines.push(`  - {id: site-${g}, label: Site number ${g} with a long descriptive name, kind: site}`);
        lines.push('devices:');
        for (let g = 0; g < 8; g++)
          for (let n = 0; n < 12; n++) {
            // (the switches are Layer 3 switches: their ports are routed, with addresses)
            const r = n === 0 ? '' : 'routed: true, ';
            lines.push(`  - id: d${g}-${n}`, `    label: Device ${n} of site ${g}`, `    type: ${n === 0 ? 'router' : 'switch'}`, ...(n === 0 ? [] : ['    layer3: true']), `    group: site-${g}`, '    interfaces:', `      - {id: up, ${r}ip: 10.${g}.0.${n + 1}/24}`, `      - {id: down${r ? ', routed: true' : ''}}`, `      - {id: wan${r ? ', routed: true' : ''}}`);
            lines.push('    logical_interfaces:', `      - {id: lo0, type: loopback, ip: 10.255.${g}.${n + 1}/32}`);
          }
        lines.push('links:');
        for (let g = 0; g < 8; g++) {
          for (let n = 1; n < 12; n++) lines.push(`  - {id: l${g}-${n}, a: "d${g}-${n}:up", b: "d${g}-${n - 1}:${n === 1 ? 'down' : 'down'}", speed: 10G}`.replace(`d${g}-${n - 1}:down`, n % 3 === 1 ? `d${g}-0:down` : `d${g}-${n - 1}:down`));
          lines.push(`  - {id: wan-${g}, a: "d${g}-0:wan", b: "d${(g + 1) % 8}-0:up", speed: 100G, label: backbone ${g}}`);
        }
        lines.push('networks:');
        for (let g = 0; g < 8; g++) lines.push(`  - {id: net-${g}, label: Site ${g} access, cidr: 10.${g}.0.0/24, vlan: ${100 + g}}`);
        lines.push('  - {id: net-lo, label: Loopbacks, cidr: 10.255.0.0/16}');
        const big = app.loadText(lines.join('\n') + '\n', 'large-network.yaml', 'file');
        const drawn = count('g.device');
        const sizes: string[] = [];
        let okBig = !!big && drawn === 96;
        for (const view of ['physical', 'logical']) {
          click(`[data-view-btn="${view}"]`);
          await tick();
          const r = await both('large-network', view);
          okBig = okBig && r.ok && r.svg.devices === 96 && r.svg.netCount >= 8 && r.png.w <= PNG_MAX_SIDE && r.png.h <= PNG_MAX_SIDE && r.png.w * r.png.h <= PNG_MAX_PIXELS * 1.001 && r.svg.w > 1500;
          sizes.push(`${view}: ${r.why} svg ${r.svg.w}x${r.svg.h} png ${r.png.w}x${r.png.h} at ${r.scale} networks ${r.svg.netCount}`);
        }
        check('a large diagram (96 devices, 8 groups, 9 networks) exports completely as PNG and SVG in both views, within the size a browser can draw', okBig, `${drawn} devices; ${sizes.join(' | ')}`);
      }
      {
        // a picture too large for one image is drawn smaller, not cut off (checked with the limits lowered for the run)
        const small = pngScale(40000, 10000);
        const huge = pngScale(100000, 100000);
        check('PNG size limits: twice the diagram size normally, reduced for very large diagrams so that the whole picture still fits', pngScale(1200, 800) === 2 && Math.abs(small - PNG_MAX_SIDE / 40000) < 1e-9 && Math.abs(huge - Math.sqrt(PNG_MAX_PIXELS) / 100000) < 1e-9 && huge < small);
      }
      {
        // failures are reported, and nothing is downloaded
        const had = downloads.length;
        const proto = HTMLCanvasElement.prototype as unknown as { toBlob: (cb: (b: Blob | null) => void) => void };
        const origToBlob = proto.toBlob;
        proto.toBlob = (cb): void => cb(null);
        click('#export-btn');
        click('#btn-export-as');
        click('#btn-export-png');
        for (let n = 0; n < 300 && !q('#modal[open]'); n++) await tick(10);
        proto.toBlob = origToBlob;
        const said = q('#modal[open]') ? q('#modal')!.textContent || '' : '';
        await answerDialog('ok');
        check(
          'a PNG export that fails is reported in a dialog (what, why, and that nothing was downloaded); nothing is downloaded and the model stays as it was',
          /Could not export the view as PNG/.test(said) && /“large-network-logical\.png” was not created: the browser could not encode a \d+ × \d+ pixel picture\./.test(said) && /Nothing was downloaded/.test(said) && /SVG export has no such limit/.test(said) && downloads.length === had && !q('#modal[open]') && count('g.device') === 96,
          said,
        );
        const xs = XMLSerializer.prototype as unknown as { serializeToString: (n: Node) => string };
        const origSer = xs.serializeToString;
        xs.serializeToString = (): string => {
          throw new Error('out of memory');
        };
        click('#export-btn');
        click('#btn-export-as');
        click('#btn-export-svg');
        for (let n = 0; n < 300 && !q('#modal[open]'); n++) await tick(10);
        xs.serializeToString = origSer;
        const saidSvg = q('#modal[open]') ? q('#modal')!.textContent || '' : '';
        await answerDialog('ok');
        check('a failing SVG export is reported the same way', /Could not export the view as SVG/.test(saidSvg) && /“large-network-logical\.svg” was not created: out of memory\./.test(saidSvg) && downloads.length === had, saidSvg);
      }
    }

    // ------------------------- the edit header, the interaction help, the YAML mark
    {
      const view = doc.defaultView as Window;
      const main = q('main') as HTMLElement;
      const rect = (e: Element): DOMRect => e.getBoundingClientRect();
      const LONG = 'a-very-long-device-identifier-that-keeps-going-' + 'x'.repeat(17);
      const LABEL = 'Long label '.repeat(12).trim();
      app.loadText(`netatlas: 1\ntitle: Header test\ndevices:\n  - id: ${LONG}\n    label: ${LABEL}\n    group: no-such-group\n    type: server\n  - id: b\n`, 'header.yaml', 'file');
      app.select('device:' + LONG);
      await tick();
      const head = (): HTMLElement => q('#side-body .insp-head') as HTMLElement;
      const part = (sel: string): HTMLElement => head().querySelector(sel) as HTMLElement;
      /** what does not fit: anything outside the header, a clipped name, a page or panel that scrolls sideways */
      const misfits = (): string[] => {
        const bad: string[] = [];
        const h = rect(head());
        if (head().scrollWidth > head().clientWidth + 1) bad.push('header overflows');
        for (const [name, sel] of [['type', '.badge'], ['state', '.ih-status'], ['Duplicate', '[data-act="dup-entity"]'], ['Delete', '[data-act="del-entity"]'], ['name', 'h3']]) {
          const r = rect(part(sel));
          if (r.left < h.left - 0.5 || r.right > h.right + 0.5 || r.width < 1) bad.push(name + ' outside the header');
        }
        const h3 = part('h3');
        if (h3.scrollWidth > h3.clientWidth + 1 || (h3.textContent || '').indexOf(LONG) < 0) bad.push('name clipped');
        const body = q('#side-body') as HTMLElement;
        if (body.scrollWidth > body.clientWidth + 1) {
          const edge = rect(body).left + body.clientWidth;
          const wide = Array.prototype.filter.call(body.querySelectorAll('*'), (e: Element) => rect(e).right > edge + 1).map((e: Element) => e.tagName + '.' + e.getAttribute('class') + (e.getAttribute('data-t') ? '[' + e.getAttribute('data-t') + ']' : ''));
          bad.push('panel scrolls sideways: ' + wide.slice(0, 4).join(', '));
        }
        if (doc.documentElement.scrollWidth > doc.documentElement.clientWidth || doc.documentElement.scrollHeight > doc.documentElement.clientHeight) bad.push('page scrolls');
        return bad;
      };
      const dup = (): HTMLButtonElement => part('[data-act="dup-entity"]') as HTMLButtonElement;
      const del = (): HTMLButtonElement => part('[data-act="del-entity"]') as HTMLButtonElement;
      const labelShown = (b: HTMLElement): boolean => view.getComputedStyle(b.querySelector('.ib-label') as HTMLElement).display !== 'none';
      const st = part('.ih-status');
      check(
        'edit header: type, validation state and actions in one row, the full name below it; actions with accessible names and tooltips; Delete looks destructive',
        !!head() && part('.ih-row .badge').textContent === 'device' && st.getAttribute('data-state') === 'error' && /^1 error$/.test((st.textContent || '').trim()) && !!st.title &&
          dup().getAttribute('aria-label') === `Duplicate device ${LONG}` && /Duplicate/.test(dup().title) && del().getAttribute('aria-label') === `Delete device ${LONG}` && /Delete/.test(del().title) &&
          del().classList.contains('danger') && view.getComputedStyle(del()).color !== view.getComputedStyle(dup()).color && !!dup().querySelector('svg') && !!del().querySelector('svg') &&
          Math.abs(rect(dup()).top - rect(part('.badge')).top) < 12 && rect(part('h3')).top >= rect(dup()).bottom - 1 && labelShown(dup()) && labelShown(del()) && !!q('#side-body .issue-list') && misfits().length === 0,
        misfits().join('; ') + ' ' + (st.textContent || ''),
      );
      for (const w of [300, 240]) {
        main.style.gridTemplateColumns = `150px minmax(0, 1fr) ${w}px`;
        await tick(30);
        check(
          `edit header in a ${w}px side panel: nothing clipped or outside, no page or panel scrolling; the actions keep their icon, accessible name and tooltip`,
          misfits().length === 0 && !labelShown(dup()) && !!dup().getAttribute('aria-label') && !!del().title && rect(dup()).width >= 20 && rect(del()).width >= 20,
          misfits().join('; '),
        );
      }
      main.style.gridTemplateColumns = '';
      await tick(30);
      // a model without problems says so in the same place
      app.select('device:b');
      await tick();
      check('an object without problems: the header says "No problems" and no issue list follows', part('.ih-status').getAttribute('data-state') === 'ok' && /No problems/.test(part('.ih-status').textContent || '') && !q('#side-body .issue-list'));

      // interaction help: grouped, every documented action, readable, adapting to the room
      const keys = q('#keys') as HTMLDetailsElement;
      const groups = Array.prototype.slice.call(keys.querySelectorAll('.keys-group')) as HTMLElement[];
      const pairs = (Array.prototype.map.call(keys.querySelectorAll('dl > div'), (d: Element) => `${((d.querySelector('dt') as HTMLElement).textContent || '').replace(/\s+/g, ' ').trim()}: ${(d.querySelector('dd') as HTMLElement).textContent}`) as string[]).join(' | ');
      const keyMisfits = (): string[] => {
        const bad: string[] = [];
        const k = rect(keys);
        if (keys.scrollWidth > keys.clientWidth + 1) bad.push('help scrolls sideways');
        Array.prototype.forEach.call(keys.querySelectorAll('dt, dd, h4, summary'), (e: HTMLElement) => {
          const r = rect(e);
          if (r.right > k.right + 0.5 || r.left < k.left - 0.5) bad.push(`"${e.textContent}" outside`);
          if (parseFloat(view.getComputedStyle(e).fontSize) < 10.5) bad.push(`"${e.textContent}" too small`);
        });
        return bad;
      };
      check(
        'interaction help: open, in two labelled groups (Pointer, Keyboard) listing every documented action',
        keys.open && keys.tagName === 'DETAILS' && /Mouse & keyboard/.test((keys.querySelector('summary') as HTMLElement).textContent || '') && groups.length === 2 &&
          groups.map((g) => (g.querySelector('h4') as HTMLElement).textContent).join() === 'Pointer,Keyboard' &&
          pairs === 'Drag background: pan | Wheel: zoom | Drag node: move | Click: select | Right-click: connect | Esc: clear | /: find | Ctrl+K: command palette | F6: next panel | P / L: view | Ctrl+Z / Y: undo / redo | C: connect | Ctrl+S: save',
        pairs,
      );
      check('… readable: side by side in a wide panel, nothing outside it, no text below 10.5px', Math.abs(rect(groups[0]).top - rect(groups[1]).top) < 2 && keyMisfits().length === 0, keyMisfits().join('; '));
      // a dialog whose highlighted button is dangerous opens on Cancel; a primary one keeps its focus
      const focusOf = async (buttons: Array<{ label: string; value: string; kind?: 'primary' | 'danger' }>): Promise<string> => {
        const done = showDialog(doc, { title: 'Focus check', body: ['Is this right?'], buttons });
        await tick(10);
        const at = doc.activeElement as HTMLElement | null;
        const v = at && at.closest('#modal') ? at.getAttribute('data-value') || at.tagName : 'outside';
        (q('#modal [data-value="cancel"]') as HTMLButtonElement).click();
        await done;
        return v;
      };
      const onDanger = await focusOf([{ label: 'Cancel', value: 'cancel' }, { label: 'Delete', value: 'go', kind: 'danger' }]);
      const onPrimary = await focusOf([{ label: 'Cancel', value: 'cancel' }, { label: 'Save', value: 'go', kind: 'primary' }]);
      const onBoth = await focusOf([{ label: 'Cancel', value: 'cancel' }, { label: 'Discard', value: 'x', kind: 'danger' }, { label: 'Save', value: 'go', kind: 'primary' }]);
      check('a dialog whose highlighted button is dangerous opens with the focus on Cancel; one with a primary button keeps it on that', onDanger === 'cancel' && onPrimary === 'go' && onBoth === 'go', `${onDanger} / ${onPrimary} / ${onBoth}`);
      // the toast waits while the pointer is over it
      const toast = q('#toast') as HTMLElement;
      showToast(doc, 'Saved.');
      toast.dispatchEvent(new MouseEvent('mouseenter'));
      await tick(3800);
      const stayed = !toast.hidden;
      toast.dispatchEvent(new MouseEvent('mouseleave'));
      showToast(doc, 'x'.repeat(120));
      await tick(3800);
      check('the toast stays while the pointer is over it, and a long message stays longer than 3.5 s', stayed && !toast.hidden, `${stayed} ${toast.hidden}`);
      toast.hidden = true;
      main.style.gridTemplateColumns = '150px minmax(0, 1fr) 240px';
      await tick(30);
      check('… in a narrow panel the groups stack, and still nothing is cut off', rect(groups[1]).top >= rect(groups[0]).bottom - 1 && keyMisfits().length === 0, keyMisfits().join('; '));
      main.style.gridTemplateColumns = '';
      await tick(30);
      const openHeight = rect(keys).height;
      (keys.querySelector('summary') as HTMLElement).click();
      const folded = !keys.open && rect(keys).height < openHeight - 30;
      (keys.querySelector('summary') as HTMLElement).click();
      check('… it folds to its heading and opens again', folded && keys.open);

      // the YAML mark: the entry of the selected object, found by structure, never by searching for its id
      const TRAP =
        'netatlas: 1\ntitle: core\n# - id: core   (a comment that looks like an entry)\ndevices:\n  - id: edge\n    label: core\n    description: "id: core"\n    interfaces: [{id: e0}]\n' +
        '  - id: core\n    label: Core switch\n    interfaces:\n      - {id: e0}\n      - id: e1\n        description: uplink\n  - id: access\n    description: |\n      - id: core\n        not: an entry\n    interfaces: [{id: e0}]\n' +
        'links:\n  - id: l1\n    a: {device: edge, interface: e0}\n    b: {device: core, interface: e0}\n';
      app.loadText(TRAP, 'trap.yaml', 'file');
      click('[data-tab="yaml"]');
      app.select('device:core');
      await tick();
      const ta = (): HTMLTextAreaElement => q('#yaml-src') as HTMLTextAreaElement;
      const band = (): HTMLElement => q('.yaml-hl') as HTMLElement;
      const lines = (): string[] => ta().value.split('\n');
      /** the expected entry: from its "- id:" line up to the next entry of the list */
      const entry = (id: string, next: string): string => `${lines().indexOf('  - id: ' + id) + 1}-${lines().indexOf(next)}`;
      const mark = (): string => ta().getAttribute('data-mark') || '';
      /** the band lies exactly behind the marked lines, inside the text area */
      const bandOk = (): boolean => {
        const [a, b] = mark().split('-').map(Number);
        if (!a || band().hidden) return false;
        const cs = view.getComputedStyle(ta());
        const lh = parseFloat(cs.lineHeight);
        const top = rect(ta()).top + ta().clientTop + parseFloat(cs.paddingTop) + (a - 1) * lh - ta().scrollTop;
        return Math.abs(rect(band()).top - top) < 1 && Math.abs(rect(band()).height - (b - a + 1) * lh) < 1 && rect(band()).left >= rect(ta()).left;
      };
      const text0 = ta().value;
      const mentions = lines().filter((l) => /\bcore\b/.test(l)).length;
      check(
        'YAML tab: selecting a device marks its entry and nothing else, although its id also appears as a title, label, quoted text, comment, reference and inside another entry’s text',
        !!q('[data-tab="yaml"].active') && mentions >= 6 && mark() === entry('core', '  - id: access') && bandOk() && ta().value === app.exportText() && /Device “core”: lines \d+–\d+ \(marked\)/.test(q('#yaml-sel')!.textContent || ''),
        `${mark()} ≠ ${entry('core', '  - id: access')} (${mentions})`,
      );
      // the mark never changes the text, the caret, the text selection or the scroll position
      ta().focus();
      ta().setSelectionRange(3, 8);
      app.select('device:edge');
      await tick();
      check(
        'selecting another object (diagram or search) moves the mark and keeps the YAML tab, the text, the focus, the caret and the text selection',
        !!q('[data-tab="yaml"].active') && mark() === entry('edge', '  - id: core') && bandOk() && ta().value === text0 && doc.activeElement === ta() && ta().selectionStart === 3 && ta().selectionEnd === 8,
        mark(),
      );
      (q('#outline-body .ol-item[data-ref="device:access"]') as HTMLElement).click();
      await tick();
      check('selecting in the left list keeps the YAML tab too, and marks the entry (its text is not mistaken for another entry)', !!q('[data-tab="yaml"].active') && mark() === `${lines().indexOf('  - id: access') + 1}-${lines().indexOf('links:')}`, mark());
      app.select('iface:core:e1');
      await tick();
      check('an interface: the mark covers that interface’s entry only', mark() === `${lines().indexOf('      - id: e1') + 1}-${lines().indexOf('      - id: e1') + 2}` && bandOk(), mark());
      app.select('device:core');
      await tick();
      // typing: the entry is found again in the changed text; the text area is left alone
      ta().scrollTop = 0;
      const typed = '# a line typed above\n' + text0;
      ta().value = typed;
      ta().dispatchEvent(new Event('input', { bubbles: true }));
      await tick(250);
      check('typing above the entry moves the mark with it, without touching the text or the scroll position', mark() === entry('core', '  - id: access') && ta().value === typed && ta().scrollTop === 0 && bandOk(), mark());
      ta().value = typed.replace('  - id: access', '  - &x id: access');
      ta().dispatchEvent(new Event('input', { bubbles: true }));
      await tick(250);
      check('while the YAML is not valid nothing is marked, and the note says why', mark() === '' && band().hidden && q('#yaml-sel')!.getAttribute('data-state') === 'unmarked' && /not marked/.test(q('#yaml-sel')!.textContent || ''));
      ta().value = typed;
      ta().dispatchEvent(new Event('input', { bubbles: true }));
      await tick(250);
      check('… and the mark is back once it is valid again', mark() === entry('core', '  - id: access') && bandOk());
      click('[data-yaml="apply"]');
      await tick();
      check('after Apply (the text is reformatted) the mark follows the entry in the new text', ta().value === app.exportText() && mark() === entry('core', '  - id: access') && bandOk(), mark());
      app.undo();
      await tick();
      check('after undo as well', !!q('[data-tab="yaml"].active') && ta().value === app.exportText() && ta().value.indexOf('# a line typed above') < 0 && mark() === entry('core', '  - id: access'), mark());
      app.redo();
      app.undo();
      // renaming: the mark follows the object to its new id
      click('[data-tab="edit"]');
      await setField('#side-body [data-t="id"]', 'core-renamed');
      click('[data-tab="yaml"]');
      await tick();
      check('after renaming the object, the mark is on its entry under the new id', mark() === entry('core-renamed', '  - id: access') && /“core-renamed”/.test(q('#yaml-sel')!.textContent || ''), mark());
      // a long file: a selected entry out of sight is scrolled into view once; afterwards the reader's scroll position is respected
      if (app.mdoc) app.mdoc.markSaved();
      app.loadExampleNamed('enterprise-wan.yaml');
      check('opening another file: no selection, nothing marked', mark() === '' && q('#yaml-sel')!.getAttribute('data-state') === 'none' && !!q('[data-tab="yaml"].active'));
      app.select('device:hq-log');
      await tick();
      const shownAt = ta().scrollTop;
      const visible = rect(band()).bottom > rect(ta()).top && rect(band()).top < rect(ta()).bottom;
      ta().scrollTop = 0;
      app.select('device:hq-log');
      await tick();
      check(
        'in a long file the newly selected entry is scrolled into view once; re-rendering the same selection keeps the scroll position the reader chose',
        shownAt > 0 && visible && ta().scrollTop === 0 && bandOk(),
        `${shownAt} ${visible} ${ta().scrollTop}`,
      );
      app.select(null);
      click('[data-tab="legend"]');
    }

    // ------------- DNS names (logical view), help texts, Details = Edit header, toolbar filters, file name, Find menu
    {
      if (app.mdoc) app.mdoc.markSaved();
      const view = doc.defaultView as Window;
      const rect = (e: Element): DOMRect => e.getBoundingClientRect();
      app.loadExampleNamed('enterprise-wan.yaml');
      click('[data-view-btn="logical"]');
      await tick();
      const m = app.session!.model;
      const chips = (): string[] => (Array.prototype.map.call(doc.querySelectorAll('#viewport g.dns-chip'), (g: Element) => (Array.prototype.map.call(g.querySelectorAll('text'), (t: Element) => t.textContent || '') as string[]).join('')) as string[]).sort();
      const drawnDevices = new Set(Array.prototype.map.call(doc.querySelectorAll('#viewport g.device'), (e: Element) => (e.getAttribute('data-ref') || '').slice(7)) as string[]);
      const expected = Array.from(new Set(m.devices.filter((d) => drawnDevices.has(d.id)).reduce((a: string[], d) => a.concat(d.dnsNames.map((x) => x.name)), []))).sort();
      const problemsNow = drawnProblems();
      check(
        'logical view: each configured DNS name once under its device (a name of two interfaces is not repeated), in its own dashed chip, readable and inside it; the physical view shows none',
        expected.length >= 3 && chips().join() === expected.join() && problemsNow.length === 0 && !!q('#viewport g.dns-chip[data-ref="device:hq-rtr1"]'),
        `${chips().join()} vs ${expected.join()} ${problemsNow.slice(0, 3).join('; ')}`,
      );
      const svgText = app.exportSvg();
      const png = await app.exportPng();
      check(
        'the logical SVG and PNG exports carry the DNS names, and the legend names them as configured (not looked up)',
        expected.every((n) => svgText.indexOf(`data-dns="${n}"`) >= 0) && /DNS name \(as configured, not looked up\)/.test(svgText) && png.width > 0,
      );
      (q('#opt-labels') as HTMLInputElement).click();
      await tick();
      const svgNoLabels = app.exportSvg();
      check('Labels off hides the DNS names, on screen and in the export with its legend entry', chips().length === 0 && svgNoLabels.indexOf('data-dns=') < 0 && !/DNS name \(as configured/.test(svgNoLabels));
      (q('#opt-labels') as HTMLInputElement).click();
      app.setDevices(m.devices.map((d) => d.id).filter((id) => id !== 'hq-rtr1'));
      await tick();
      check('a device left out by the Devices filter takes its DNS names with it', chips().indexOf('hq-rtr1.acme.example') < 0 && chips().indexOf('syslog.acme.example') >= 0 === drawnDevices.has('hq-log'), chips().join());
      app.setDevices(m.devices.map((d) => d.id));
      click('[data-view-btn="physical"]');
      await tick();
      check('… and the physical view draws no DNS names', chips().length === 0);

      // short help: no routine explanation longer than a line or two
      app.select('device:hq-rtr1');
      click('[data-tab="edit"]');
      await tick();
      const helps = Array.prototype.map.call(doc.querySelectorAll('#side-body .help, #side-body .muted.small:not(.used-by)'), (e: Element) => (e.textContent || '').trim()) as string[];
      const long = helps.filter((t) => t.length > 90);
      const labelField = Array.prototype.find.call(doc.querySelectorAll('#side-body .field'), (f: Element) => ((f.querySelector(':scope > label') || { textContent: '' }).textContent || '') === 'Label') as HTMLElement | undefined;
      check(
        'editor help is short: no hint over 90 characters in a device form; the label hint is just that line breaks are kept',
        helps.length > 3 && long.length === 0 && !!labelField && ((labelField.querySelector('.help') || { textContent: '' }).textContent || '') === 'Line breaks are kept.',
        long.join(' | '),
      );
      click('[data-tab="legend"]');
      await tick();
      const legendNotes = Array.prototype.map.call(doc.querySelectorAll('#side-body p'), (e: Element) => (e.textContent || '').trim()) as string[];
      check(
        'the physical legend shows ports and network differences as symbols, not as a paragraph',
        legendNotes.every((t) => t.length <= 90) && !legendNotes.some((t) => /Small squares are ports/.test(t)) && /Port \(label: interface name\)/.test(q('#side-body')!.textContent || ''),
        legendNotes.join(' | '),
      );

      // Details and Edit: one header design, the same identity and problem state; the id is in the header, not a first row
      const headOf = (): { kind: string; name: string; id: string; state: string; text: string } => {
        const h = q('#side-body .insp-head') as HTMLElement;
        const t = (sel: string): string => ((h && h.querySelector(sel)) || { textContent: '' }).textContent || '';
        return { kind: t('.badge'), name: t('.ih-name'), id: t('.ih-id'), state: h ? (h.querySelector('.ih-status') as HTMLElement).getAttribute('data-state') || '' : '', text: t('.ih-status') };
      };
      const sameHeads = async (ref: string): Promise<[boolean, string]> => {
        app.select(ref);
        click('[data-tab="edit"]');
        await tick();
        const e = headOf();
        click('[data-tab="details"]');
        await tick();
        const d = headOf();
        const firstRow = ((q('#side-body table.kv th') || { textContent: '' }).textContent || '').trim();
        return [JSON.stringify(e) === JSON.stringify(d) && !!d.kind && !!d.name && d.state !== '' && firstRow !== 'id', `${JSON.stringify(e)} / ${JSON.stringify(d)} first row "${firstRow}"`];
      };
      for (const ref of ['device:hq-log', 'link:l-rtr1-fw', 'relation:gre-muc', 'network:net-transit']) {
        const [ok, why] = await sameHeads(ref);
        check(`Details and Edit show the same header for ${ref}: kind, name, ID beside it, problem state; Details no longer starts with an "id" row`, ok, why);
      }
      const idEl = q('#side-body .insp-head .ih-id') as HTMLElement;
      check('the ID in the header is plain text that can be selected and copied on its own', !!idEl && idEl.textContent === 'net-transit' && view.getComputedStyle(idEl).userSelect !== 'none');
      const broken = app.loadText('netatlas: 1\ndevices:\n  - id: r1\n    group: nowhere\n  - id: r2\n', 'broken.yaml', 'file');
      const [okBroken, whyBroken] = await sameHeads('device:r1');
      check('an object with an error: the same "1 error" state in Details and Edit', broken.ok && okBroken && headOf().state === 'error' && /1 error/.test(headOf().text), whyBroken);

      // the bottom bar: the file name as a badge at its start; a long one is shortened and never widens the page
      const LONGNAME = 'acme-'.repeat(30) + 'network.yaml';
      app.loadText('netatlas: 1\ntitle: Long name\ndevices:\n  - id: a\n', LONGNAME, 'file');
      await tick();
      const badge = q('#status .fname') as HTMLElement;
      const bar = rect(q('#status') as HTMLElement);
      check(
        'status bar: the file name is a badge at the start (full name and how it is saved as tooltip); a long name is cut with "…" inside the bar, the rest of the status follows on the same line, the page does not scroll',
        !!badge && badge === (q('#status') as HTMLElement).firstElementChild && badge.title.indexOf(LONGNAME + ': ') === 0 && /opened read-only/.test(badge.title) &&
          (q('#status .fname-text') as HTMLElement).scrollWidth > (q('#status .fname-text') as HTMLElement).clientWidth && view.getComputedStyle(q('#status .fname-text') as HTMLElement).textOverflow === 'ellipsis' &&
          rect(badge).right <= bar.right && /1 devices/.test(q('#status .status-rest')!.textContent || '') && Math.abs(rect(q('#status .status-rest') as HTMLElement).top - rect(badge).top) < 6 &&
          doc.documentElement.scrollWidth <= doc.documentElement.clientWidth,
      );

      // the toolbar filters: one row; in a narrow toolbar the lower-priority ones go into "Filters", which says what is off
      app.loadExampleNamed('enterprise-wan.yaml');
      click('[data-view-btn="logical"]');
      await tick();
      const top = q('header.topbar') as HTMLElement;
      const more = q('#more-filters-btn') as HTMLButtonElement;
      const group = q('#view-filters') as HTMLElement;
      const inline = (): string[] => (Array.prototype.map.call(group.querySelectorAll(':scope > label.opt'), (e: Element) => (e.textContent || '').trim()) as string[]);
      const oneRow = (): boolean => {
        const parts = (Array.prototype.slice.call(group.children) as HTMLElement[]).filter((e) => e.offsetWidth > 0);
        const mid = parts.map((e) => rect(e).top + rect(e).height / 2);
        return mid.every((y) => Math.abs(y - mid[0]) < 2.5);
      };
      const ORDER = ['Labels', 'Groups / Locations', 'Networks', 'Routes'];
      const wideInline = inline();
      check(
        'wide window: the filters on one row, by priority; whatever does not fit is in the Filters drop-down (none in a window wide enough)',
        wideInline.length >= 1 && wideInline.join() === ORDER.slice(0, wideInline.length).join() && more.hidden === (wideInline.length === ORDER.length) && oneRow(),
        wideInline.join(),
      );
      top.style.maxWidth = '540px';
      app.layoutFilters();
      await tick();
      const narrowInline = inline();
      check(
        'narrow toolbar: the filters stay on one row; Devices and Device types stay; Routes, then Networks, … move into the Filters drop-down by priority',
        // the ones that stay inline are the highest-priority ones, in order (possibly none at this width)
        oneRow() && !more.hidden && narrowInline.length <= wideInline.length && narrowInline.join() === ORDER.slice(0, narrowInline.length).join() &&
          !!q('#more-filters #opt-routes') && !!q('#view-filters > .devices-wrap') && !!q('#view-filters > .types-wrap') && rect(group).right <= rect(top).right + 0.5 && doc.documentElement.scrollWidth <= doc.documentElement.clientWidth,
        narrowInline.join(),
      );
      more.focus();
      more.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
      await tick();
      const firstInside = doc.activeElement as HTMLInputElement;
      const opened = !(q('#more-filters') as HTMLElement).hidden && more.getAttribute('aria-expanded') === 'true' && !!firstInside && (q('#more-filters') as HTMLElement).contains(firstInside);
      const servers = q('#opt-routes') as HTMLInputElement;
      servers.click();
      await tick();
      const offShown = /1 off/.test(more.textContent || '') && more.classList.contains('filtered') && /Routes/.test(more.getAttribute('aria-label') || '') && !app.session!.state.showRoutes;
      (q('#more-filters') as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await tick();
      check(
        'the Filters drop-down works from the keyboard (arrow down opens it at its first switch, Esc closes it and returns to the button), and its button says that a filter inside is off',
        opened && offShown && (q('#more-filters') as HTMLElement).hidden && doc.activeElement === more,
        `${opened} ${more.textContent}`,
      );
      top.style.maxWidth = '';
      app.layoutFilters();
      await tick();
      check(
        'back to a wide toolbar: the same filters are inline again, with their state kept (Routes still off, shown unchecked)',
        inline().join() === wideInline.join() && !servers.checked && (wideInline.length === ORDER.length ? more.hidden && servers.parentElement!.parentElement === group : !more.hidden && /1 off/.test(more.textContent || '')) && oneRow(),
        inline().join(),
      );
      servers.click();
      await tick();

      // the Find menu: Find in diagram… and Filter object list… live there (and nowhere else), with the menus' keyboard rules
      const viewBtn = q('#find-btn') as HTMLButtonElement;
      {
        // its name in both views: the visible text (which is also the button's accessible name), the tooltip and the menu's label;
        // the View group of Physical / Logical keeps its own name
        const names: string[] = [];
        for (const v of ['physical', 'logical']) {
          click(`[data-view-btn="${v}"]`);
          names.push([(viewBtn.textContent || '').replace('▾', '').trim(), viewBtn.getAttribute('aria-label') === null, viewBtn.title, (q('#find-menu') as HTMLElement).getAttribute('aria-label'), (q('#view-title') as HTMLElement).textContent].join('|'));
        }
        check(
          'the menu with Find in diagram… and Filter object list… is named "Find" in both views (text, accessible name, tooltip, the menu’s label); the Physical / Logical group is still "View"',
          names.every((n) => n === 'Find|true|Find: find in the diagram, filter the object list|Find|View'),
          names.join(' / '),
        );
      }
      click('#export-btn');
      (q('#export-menu') as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
      await tick();
      const viaArrow = !(q('#find-menu') as HTMLElement).hidden && viewBtn.getAttribute('aria-expanded') === 'true' && (q('#find-menu') as HTMLElement).contains(doc.activeElement);
      const entries = textsOf('#find-menu button');
      check(
        'Find menu next to Export: Find in diagram… (/), Filter object list…, Saved views…, Applications, VLANs and VRFs… and Command palette… (Ctrl+K), reached with the arrow keys like File and Export; no search box in the toolbar, no filter box always in the outline',
        viaArrow && entries.join(' | ') === 'Find in diagram…/ | Filter object list… | Saved views… | Applications, VLANs and VRFs… | Command palette…Ctrl+K' && !q('header.topbar #search') && !q('header.topbar [data-t="outline-filter"]') &&
          /in the diagram/.test((q('#btn-find') as HTMLElement).title) && /object list/.test((q('#btn-outline-filter') as HTMLElement).title) && /diagram is not changed/.test((q('#btn-outline-filter') as HTMLElement).title),
        `${viaArrow} ${entries.join(' | ')}`,
      );
      (q('#find-menu') as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      click('#find-btn');
      click('#btn-find');
      await tick();
      const s = q('#search') as HTMLInputElement;
      const findOpened = app.findOpen && doc.activeElement === s && (q('#find-menu') as HTMLElement).hidden;
      s.value = 'hq-fw';
      s.dispatchEvent(new Event('input', { bubbles: true }));
      await tick();
      const hits = doc.querySelectorAll('#search-results [data-goto]').length;
      s.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      await tick();
      const picked = app.session!.state.selected === 'device:hq-fw';
      s.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await tick();
      check('Find → Find in diagram… opens the Find bar with the cursor in it; typing lists matches, Enter selects the first, Esc closes the bar', findOpened && hits >= 1 && picked && !app.findOpen && s.value === '' && (q('#find-bar') as HTMLElement).getAttribute('aria-label') === 'Find in diagram', `${findOpened} ${hits} ${picked}`);
      (doc.activeElement as HTMLElement | null)?.blur?.();
      doc.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true, cancelable: true }));
      await tick();
      check('"/" still opens Find', app.findOpen && doc.activeElement === s);
      app.closeFind();
      click('#find-btn');
      click('#btn-outline-filter');
      await tick();
      const of = q('#outline [data-t="outline-filter"]') as HTMLInputElement;
      const ofOpened = !!of && doc.activeElement === of && of.placeholder === 'Filter the object list…';
      const diagramBefore = new XMLSerializer().serializeToString(q('#viewport') as Element);
      of.value = 'muc';
      of.dispatchEvent(new Event('input', { bubbles: true }));
      await tick();
      const listed = textsOf('#outline .ol-item .ol-label');
      const of2 = q('#outline [data-t="outline-filter"]') as HTMLInputElement;
      of2.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await tick();
      check(
        'Find → Filter object list… shows the filter at the top of the outline with the cursor in it; it filters the list, not the diagram; Esc clears and removes it',
        ofOpened && new XMLSerializer().serializeToString(q('#viewport') as Element) === diagramBefore && listed.indexOf('muc-rtr') >= 0 && listed.indexOf('hq-rtr1') < 0 && !q('#outline [data-t="outline-filter"]') && textsOf('#outline .ol-item').length > listed.length,
        listed.join(' | '),
      );
      app.mdoc!.markSaved();
      // a filter switched off before closing: the start screen shows the defaults again
      (q('#opt-labels') as HTMLInputElement).click();
      const labelsOff = !(q('#opt-labels') as HTMLInputElement).checked && !app.session!.state.showLabels;
      app.closeModel();
      check('without a model both View entries are disabled, like Export', (q('#btn-find') as HTMLButtonElement).disabled && (q('#btn-outline-filter') as HTMLButtonElement).disabled && !app.openFind());
      {
        // the start screen: every diagram filter is greyed out and inert, inline or in the Filters drop-down, in either view
        const ids = ['opt-labels', 'opt-groups', 'opt-networks', 'opt-routes'];
        const boxes = ids.map((id) => q('#' + id) as HTMLInputElement);
        const devBtn = q('#devices-btn') as HTMLButtonElement;
        const moreBtn = q('#more-filters-btn') as HTMLButtonElement;
        const typesBtn = q('#types-btn') as HTMLButtonElement;
        const allOff = (): boolean => boxes.every((b) => b.disabled && b.checked) && devBtn.disabled && typesBtn.disabled && moreBtn.disabled;
        const wide = allOff() && doc.body.getAttribute('data-state') === 'empty';
        const faded = boxes.every((b) => Number(doc.defaultView!.getComputedStyle(b.closest('label.opt') as Element).opacity) < 1);
        // clicks, keyboard focus and Space do nothing
        const tried: string[] = [];
        for (const b of boxes) {
          b.click();
          b.focus();
          if (doc.activeElement === b) tried.push('focus ' + b.id);
          b.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
          (b.closest('label') as HTMLElement).click();
          if (!b.checked) tried.push('changed ' + b.id);
        }
        // a narrow toolbar collapses filters into the drop-down: its button is disabled too, and it does not open
        const top = q('header.topbar') as HTMLElement;
        top.style.maxWidth = '360px';
        app.layoutFilters();
        await tick();
        const collapsed = !moreBtn.hidden;
        moreBtn.click();
        app.openMoreFilters(true, true);
        moreBtn.focus();
        moreBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
        await tick();
        const panelClosed = (q('#more-filters') as HTMLElement).hidden && moreBtn.getAttribute('aria-expanded') === 'false' && doc.activeElement !== moreBtn;
        devBtn.click();
        typesBtn.click();
        const devClosed = (q('#devices-panel') as HTMLElement).hidden && (q('#types-panel') as HTMLElement).hidden;
        top.style.maxWidth = '';
        app.layoutFilters();
        check(
          'start screen: Devices, Device types, Labels, Groups / Locations, Networks and Routes are disabled and greyed out, also when collapsed into a disabled Filters drop-down; clicks, focus and keys change nothing',
          labelsOff && wide && faded && !tried.length && collapsed && moreBtn.disabled && panelClosed && devClosed && allOff() && !app.session,
          `${labelsOff} ${wide} ${faded} ${tried.join()} collapsed=${collapsed} ${panelClosed} ${devClosed}`,
        );
        // the Auto-arrange button: disabled, no status, and the A key does nothing
        doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
        await tick(10);
        check('start screen: the Auto-arrange options are disabled without a status, and A does nothing', STRATS.every((st) => arrangeBtn(st).disabled) && shown().st === '' && shown().current === '' && !q('#modal[open]') && !app.mdoc);
      }
      app.loadExample(0);
      {
        const ids = ['opt-labels', 'opt-groups'];
        const ss = app.session!;
        const physOk = ids.every((id) => !(q('#' + id) as HTMLInputElement).disabled && (q('#' + id) as HTMLInputElement).checked) && !(q('#devices-btn') as HTMLButtonElement).disabled && !(q('#types-btn') as HTMLButtonElement).disabled && !(q('#more-filters-btn') as HTMLButtonElement).disabled;
        click('[data-view-btn="logical"]');
        const net = q('#opt-networks') as HTMLInputElement;
        const logOk = !net.disabled && net.checked;
        click('[data-view-btn="physical"]');
        check(
          'opening a model enables every diagram filter again with its default (all on), in the physical and the logical view',
          physOk && logOk && ss.state.showLabels && ss.state.showGroups && ss.state.showNetworks && ss.state.hiddenTypes.size === 0 && !ss.isFiltered(),
          `${physOk} ${logOk}`,
        );
      }
    }

    // ------------------------------------------------ saving to a file the page may write (a stand-in for the browser's file handles)
    {
      interface FakeHandle extends WritableFile {
        text: string;
        writes: number;
        perm: string;
        fail: boolean;
      }
      const handle = (name: string, text = '', perm = 'granted'): FakeHandle => {
        const h: FakeHandle = {
          kind: 'file',
          name,
          text,
          writes: 0,
          perm,
          fail: false,
          getFile: async () => new File([h.text], name),
          queryPermission: async () => h.perm,
          requestPermission: async () => (h.perm === 'prompt' ? (h.perm = 'granted') : h.perm),
          createWritable: async () => {
            let buf = '';
            return {
              write: async (d: string): Promise<void> => {
                if (h.fail) throw new Error('the disk is full');
                buf += d;
              },
              close: async (): Promise<void> => {
                h.text = buf;
                h.writes++;
              },
            };
          },
        };
        return h;
      };
      let nextSave: FakeHandle | null = null;
      let nextOpen: FakeHandle | null = null;
      let suggested = '';
      let picks = 0;
      const abort = (): Error => Object.assign(new Error('The user aborted a request.'), { name: 'AbortError' });
      app.fileAccess = {
        saveFile: async (name: string) => {
          picks++;
          suggested = name;
          const h = nextSave;
          nextSave = null;
          if (!h) throw abort();
          return h;
        },
        openFile: async () => {
          const h = nextOpen;
          nextOpen = null;
          if (!h) throw abort();
          return h;
        },
      };
      const md = (): ModelDoc => app.mdoc as ModelDoc;
      const edit = (title: string): void => {
        md().setText(['title'], title);
        (app as unknown as { afterEdit(n?: string): void }).afterEdit();
      };
      const toastText = (): string => q('#toast')!.textContent || '';
      const saveBtn = q('#btn-save') as HTMLButtonElement;
      const saveAsBtn = q('#btn-save-as') as HTMLButtonElement;
      const activeEx = (): string => (Array.prototype.map.call(doc.querySelectorAll('#menu-examples .active-example'), (e: Element) => e.getAttribute('data-example')) as string[]).join();
      const had = downloads.length;

      app.loadExample(2);
      edit('Minimal, to be saved');
      const before = { save: saveBtn.disabled, saveAs: saveAsBtn.disabled, ex: activeEx() };
      // a cancelled picker changes nothing
      click('#menu-btn');
      saveAsBtn.click();
      await tick(30);
      check(
        'Save model as…: closing the save picker without choosing saves nothing, keeps every edit and the unsaved state, and says so',
        before.save && !before.saveAs && before.ex === '2' && picks === 1 && suggested === 'datacenter-evpn.yaml' && md().dirty && !app.linked && activeEx() === '2' && /cancelled: nothing was saved/.test(toastText()) && downloads.length === had && !q('#modal[open]'),
        `${JSON.stringify(before)} picks=${picks} ${toastText()}`,
      );
      // choosing a file saves there and links the model to it: the example becomes the user's file
      const mine = handle('my-minimal.yaml');
      nextSave = mine;
      click('#menu-btn');
      saveAsBtn.click();
      await tick(30);
      const fs = app.fileState();
      check(
        'Save model as… with a chosen file writes the YAML there, links the model to it (Save model becomes available) and stops marking the example; nothing is downloaded',
        mine.writes === 1 && mine.text === app.exportText() && !md().dirty && app.linked && !saveBtn.disabled && md().fileName === 'my-minimal.yaml' && activeEx() === '' && fs.kind === 'linked' &&
          (q('#status .fname-text') as HTMLElement).textContent === 'my-minimal.yaml' && !q('#status .fname .mod-dot') && /Saved as “my-minimal\.yaml”\. Save model now updates this file\./.test(toastText()) && downloads.length === had,
        `${mine.writes} ${fs.kind} ${toastText()}`,
      );
      // Save model: no file name, no confirmation of the application
      edit('Minimal, saved twice');
      const dotOnSave = saveBtn.getAttribute('data-modified') === 'true' && !!q('#status .fname .mod-dot');
      doc.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true }));
      await tick(30);
      check(
        'Save model (Ctrl+S) updates the linked file at once: no file name asked, no dialog; the modified marks go away',
        dotOnSave && mine.writes === 2 && /title: Minimal, saved twice/.test(mine.text) && !md().dirty && !q('#modal[open]') && picks === 2 && saveBtn.getAttribute('data-modified') === 'false' && /Saved “my-minimal\.yaml”\./.test(toastText()),
        `${dotOnSave} writes=${mine.writes} picks=${picks}`,
      );
      // modified follows undo and redo against what was saved
      app.undo();
      const afterUndo = md().dirty && !!q('#status .fname .mod-dot');
      app.redo();
      check('after saving, undo marks the model modified again (it differs from the saved file) and redo returns to the saved state', afterUndo && !md().dirty && !q('#status .fname .mod-dot'));
      // a failed write keeps everything, including the link
      edit('Minimal, write fails');
      mine.fail = true;
      click('#menu-btn');
      saveBtn.click();
      await tick(30);
      const failText = q('#modal[open]') ? q('#modal')!.textContent || '' : '';
      await answerDialog('ok');
      mine.fail = false;
      check(
        'a failed write is reported with the reason; the changes and the unsaved state are kept, and the model stays linked to its file',
        /The model was not saved/.test(failText) && /“my-minimal\.yaml” was not saved: the disk is full\./.test(failText) && /still marked as modified/.test(failText) && md().dirty && app.linked && mine.writes === 2 && /title: Minimal, saved twice/.test(mine.text),
        failText,
      );
      // a refused permission ends the link: Save model is no longer offered, Save model as… still is
      mine.perm = 'denied';
      click('#menu-btn');
      saveBtn.click();
      await tick(30);
      const deniedText = q('#modal[open]') ? q('#modal')!.textContent || '' : '';
      await answerDialog('ok');
      check(
        'a refused write permission is reported; the changes stay unsaved, Save model becomes unavailable and Save model as… stays available',
        /did not allow this page to write to the file/.test(deniedText) && /Save model is no longer available for this file/.test(deniedText) && md().dirty && !app.linked && saveBtn.disabled && !saveAsBtn.disabled && mine.writes === 2,
        deniedText,
      );
      // Open model… with the browser's picker links the model to the opened file (write permission is asked for on the first save)
      const opened = handle('opened.yaml', exampleNamed('metro-ring.yaml')!.text, 'prompt');
      nextOpen = opened;
      click('#menu-btn');
      click('#open');
      // (on a slow machine the question about the unsaved changes, and the opening after it, take longer than a few ticks)
      for (let n = 0; n < 300 && !q('#modal[open]'); n++) await tick(10);
      const discarded = await answerDialog('discard');
      for (let n = 0; n < 1000 && (!app.mdoc || md().fileName !== 'opened.yaml'); n++) await tick(10);
      const linkedAfterOpen = app.linked && !saveBtn.disabled && app.fileState().kind === 'linked' && activeEx() === '';
      edit('Opened and saved');
      doc.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true }));
      await tick(30);
      check(
        'Open model… through the browser’s picker links the model to the opened file; Save model asks the browser for write permission and updates that file',
        linkedAfterOpen && opened.perm === 'granted' && opened.writes === 1 && /title: Opened and saved/.test(opened.text) && !md().dirty,
        `${linkedAfterOpen} ${opened.perm} ${opened.writes} discard answered=${discarded} file=${app.mdoc ? md().fileName : ''}`,
      );
      // a file read through the file input (or dropped without a handle) is never linked
      await app.loadFile(new File([exampleNamed('minimal.yaml')!.text], 'from-input.yaml'));
      const inputState = [app.linked, saveBtn.disabled, app.fileState().kind].join();
      // Ctrl+S without a link means Save model as…; here the picker is cancelled
      edit('From the input, edited');
      doc.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true }));
      await tick(30);
      check(
        'a file opened through the file input is not linked (Save model unavailable); Ctrl+S then opens Save model as…, and cancelling it keeps the changes',
        inputState === 'false,true,unlinked' && picks === 3 && md().dirty && md().fileName === 'from-input.yaml',
        inputState + ' picks=' + picks,
      );
      md().markSaved();
      // the example mark follows what is open: another example, a new model, closing
      app.loadExample(0);
      const a0 = activeEx();
      app.loadExample(3);
      const a3 = activeEx();
      app.newModel();
      const aNew = activeEx();
      app.loadExample(1);
      const a1 = activeEx();
      app.closeModel();
      check('the example mark moves to another example, and is cleared by a new model and by closing the model', a0 === '0' && a3 === '3' && aNew === '' && a1 === '1' && activeEx() === '', [a0, a3, aNew, a1, activeEx()].join('|'));
      // without a save picker, a downloaded copy is not a saved file: the example stays the example
      app.fileAccess = { saveFile: null, openFile: null };
      app.loadExample(2);
      edit('Example, downloaded');
      click('#menu-btn');
      saveAsBtn.click();
      await answerDialog('download');
      await tick(30);
      check(
        'without a save picker, Save model as… downloads a copy: the status says it is a copy that is not linked, the example stays marked, Save model stays unavailable',
        downloads.length === had + 1 && downloads[downloads.length - 1].name === 'datacenter-evpn.yaml' && app.fileState().kind === 'copy' && /copy downloaded as “datacenter-evpn\.yaml”, not linked to a file/.test(q('#status .file-state')!.textContent || '') && activeEx() === '2' && saveBtn.disabled && !md().dirty,
        app.fileState().text,
      );
    }

    // ------------------------------------------------ Auto-arrange options in the application
    {
      app.loadExampleNamed('metro-ring.yaml');
      app.setView('physical');
      const md = (): ModelDoc => app.mdoc as ModelDoc;
      const pos =(v: 'physical' | 'logical'): string => JSON.stringify(Array.from(app.session!.positionsFor(v)));
      const want = (v: 'physical' | 'logical', st: 'default' | 'compact' | 'structured'): string => JSON.stringify(Array.from(md().autoLayout(v, st)));
      const logBefore = pos('logical');
      click('#btn-arrange-compact');
      await tick(10);
      const compactShown = pos('physical') === want('physical', 'compact') && shown().current === 'compact' && arrangeBtn('compact').disabled && !arrangeBtn('default').disabled && !arrangeBtn('structured').disabled && /arranged with Compact/.test(shown().desc);
      const undoLabel = md().canUndo();
      click('#btn-arrange-structured');
      await tick(10);
      const structuredShown = pos('physical') === want('physical', 'structured') && shown().current === 'structured';
      // Structured draws every cable with horizontal and vertical segments only, and says so on the scene
      const straight = (): boolean => {
        const scene = q('#canvas .scene');
        const paths = Array.from(doc.querySelectorAll('#canvas .cable-line'));
        return !!scene && scene.classList.contains('orthogonal') && paths.length > 0 && paths.every((pa) => {
          const pts = (pa.getAttribute('d') || '').match(/-?[\d.]+/g)!.map(Number);
          for (let k = 0; k + 3 < pts.length; k += 2) if (Math.abs(pts[k] - pts[k + 2]) > 0.15 && Math.abs(pts[k + 1] - pts[k + 3]) > 0.15) return false;
          return true;
        });
      };
      const rightAngles = straight();
      click('#btn-arrange-structured');
      await tick(10);
      check(
        'Auto-arrange → Compact and → Structured arrange the physical view (one undo step each), the matching option is selected and disabled, the others stay available; Structured draws the cables at right angles only; the logical view is not changed',
        compactShown && undoLabel === 'Auto-arrange (physical view, Compact)' && structuredShown && rightAngles && md().canUndo() === 'Auto-arrange (physical view, Structured)' && pos('logical') === logBefore && status('logical') === 'auto',
        `${compactShown} ${undoLabel} ${structuredShown} ${rightAngles}`,
      );
      // a device moved after Structured: its cables are routed again, still at right angles; undo takes the move back
      {
        const sv0 = app.session!;
        const id0 = sv0.model.devices[0].id;
        const p0 = sv0.positionsFor('physical').get(id0)!;
        md().movePositions('physical', new Map([[id0, { x: p0.x + 120, y: p0.y + 60 }]]), 'Move ' + id0);
        (app as unknown as { afterEdit(n?: string): void }).afterEdit();
        const stillStraight = straight() && shown().current === '' && /keep the right angles of Structured/.test(shown().desc);
        app.undo();
        check('a device moved after Structured: no option is selected, the lines keep their right angles (the status says so); undo brings Structured back', stillStraight && shown().current === 'structured', `${stillStraight} ${shown().desc}`);
      }
      // the match comes from the positions and the routing: undo brings Compact back as the selected option, with standard routing
      app.undo();
      const back = shown().current === 'compact' && !q('#canvas .scene')!.classList.contains('orthogonal');
      // a manual move: nothing matches, all three can be used, and replacing it asks first
      const sv = app.session!;
      const id = sv.model.devices[0].id;
      const p = sv.positionsFor('physical').get(id)!;
      md().movePositions('physical', new Map([[id, { x: p.x + 333, y: p.y + 77 }]]), 'Move ' + id);
      (app as unknown as { afterEdit(n?: string): void }).afterEdit();
      const manual = shows('physical', 'manual');
      click('#btn-arrange-compact');
      await tick(10);
      const asked = !!q('#modal[open]') && /Replace manual positions in the physical view\?/.test(q('#modal')!.textContent || '') && !!q('#modal [data-value="arrange"]') && /Compact/.test(q('#modal [data-value="arrange"]')!.textContent || '');
      await answerDialog('cancel');
      const kept = sv.positionsFor('physical').get(id)!.x === p.x + 333;
      check('the selected option follows the positions (after undo: Compact); after a manual move no option is selected, and replacing manual positions with any option asks first (Cancel keeps them)', back && manual && asked && kept, `${back} ${manual} ${asked} ${kept}`);
      // a filtered view: the options arrange the shown devices only, temporarily
      const yaml = app.exportText();
      app.setDevices(sv.model.devices.slice(0, 4).map((d) => d.id));
      click('#btn-arrange-structured');
      await tick(10);
      const filtered = app.session!.filteredArrangedWith('physical');
      check('in a filtered view an option arranges the shown devices only, temporarily: the YAML is unchanged and the option is selected', filtered[0] === 'structured' && shown().current === 'structured' && app.exportText() === yaml && (q('#arrange-group') as HTMLElement).getAttribute('data-filtered') === 'true', filtered.join());
      app.setDevices(sv.model.devices.map((d) => d.id));
      md().markSaved();
      // identical results: a model with one device gets the same positions from every strategy; the tie is resolved in favour of Default
      app.newModel();
      md().addEntity('device');
      (app as unknown as { afterEdit(n?: string): void }).afterEdit();
      const same = STRATS.map((st) => `${st}:${arrangeBtn(st).getAttribute('aria-pressed')}/${arrangeBtn(st).disabled}/${arrangeBtn(st).classList.contains('same')}`).join(' ');
      check(
        'when strategies give identical positions, Default is the selected one and the others are disabled and say they give the same positions (they never pretend to differ)',
        // (Structured routes at right angles and puts the device on its grid: it is a change)
        same === 'default:true/true/false compact:false/true/true structured:false/false/false' && /gives exactly the same positions as Default/.test(arrangeBtn('compact').title) && /\(Compact gives the same positions\)/.test(shown().desc),
        same + ' ' + shown().desc,
      );
      md().markSaved();
    }

    // ------------------------------------------------ interfaces in the diagram, and connecting them
    {
      const md = (): ModelDoc => app.mdoc as ModelDoc;
      const center = (e: Element): { x: number; y: number } => {
        const r = e.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      };
      const ptr = (e: Element, type: string, button = 0): void => {
        const c = center(e);
        e.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX: c.x, clientY: c.y, button, pointerId: 31, isPrimary: true }));
      };
      const leftClick = (e: Element): void => {
        ptr(e, 'pointerdown');
        ptr(e, 'pointerup');
      };
      const rightClick = (e: Element): MouseEvent => {
        const c = center(e);
        const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: c.x, clientY: c.y, button: 2 });
        e.dispatchEvent(ev);
        return ev;
      };
      const el = (ref: string): Element => q(`#viewport [data-endpoint][data-ref="${ref}"]`) as unknown as Element;
      const cls = (ref: string): string => ['conn-source', 'conn-ok', 'conn-no', 'conn-start'].filter((c) => el(ref) && el(ref).classList.contains(c)).join();
      const toastText = (): string => q('#toast')!.textContent || '';

      // physical view: every port of a shown device, cabled or not
      app.loadExampleNamed('device-types.yaml');
      app.setView('physical');
      await tick();
      const chips = (Array.prototype.map.call(doc.querySelectorAll('#viewport g.port-chip'), (e: Element) => e.getAttribute('data-ref')) as string[]).join();
      const chipTexts = (Array.prototype.map.call(doc.querySelectorAll('#viewport g.port-chip text'), (e: Element) => e.textContent) as string[]).join();
      check(
        'physical view: a device’s ports without a cable are drawn as selectable chips in its box, each with its full name (also in a long run of similar names); ports with a cable stay ports',
        chips === 'iface:access:Et3,iface:access:Et4,iface:access:Et5,iface:access:Et6,iface:access:Et7,iface:access:Et8,iface:sep:mgmt0' && chipTexts === 'Et3,Et4,Et5,Et6,Et7,Et8,mgmt0' && !q('#viewport .if-chip-prefix') && !!q('#viewport rect.port[data-ref="iface:access:Et1"]') && drawnProblems().length === 0,
        chips + ' ' + chipTexts + ' ' + drawnProblems().slice(0, 3).join('; '),
      );
      // left click selects the interface and opens it in the Edit tab; it never starts a connection
      leftClick(el('iface:access:Et5'));
      await tick();
      check(
        'left-clicking an interface chip selects that interface and opens it in the Edit tab (its card open); no connection is started',
        app.session!.state.selected === 'iface:access:Et5' && !!q('[data-tab="edit"].active') && !!q('#side-body details.card[open]') && /Et5/.test((q('#side-body details.card[open] .card-title') as HTMLElement).textContent || '') && !app.connecting && !q('#canvas.connecting'),
        String(app.session!.state.selected),
      );
      app.select(null);
      // where a connection can start: ports without a cable and devices, not a port that has one
      const startable = cls('iface:access:Et3') === 'conn-start' && cls('device:nms') === 'conn-start' && cls('iface:access:Et1') === '';
      // the right-click on the background is the browser's, not ours
      const bg = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 });
      (q('#canvas') as unknown as Element).dispatchEvent(bg);
      // first right-click: the draft starts at that endpoint, with a line to the pointer
      const first = rightClick(el('iface:access:Et3'));
      const svg = q('#canvas') as unknown as Element;
      const c3 = center(el('device:nms'));
      svg.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: c3.x, clientY: c3.y, pointerId: 32 }));
      const line = q('#conn-line');
      check(
        'right-click on an eligible endpoint starts a connection: the browser menu is suppressed only there, the endpoint is marked, compatible endpoints are marked, incompatible ones are not, and a line follows the pointer',
        startable && !bg.defaultPrevented && first.defaultPrevented && app.connecting && !!q('#canvas.connecting') && cls('iface:access:Et3') === 'conn-source' && cls('device:nms') === 'conn-ok' && cls('iface:access:Et4') === 'conn-ok' &&
          cls('iface:access:Et1') === 'conn-no' && cls('device:access') === 'conn-no' && !!line && line.getAttribute('x2') !== null && !(q('#connect-bar') as HTMLElement).hidden,
        [startable, bg.defaultPrevented, first.defaultPrevented, cls('iface:access:Et3'), cls('device:nms'), cls('iface:access:Et1'), cls('device:access'), !!line].join(' '),
      );
      // an incompatible second endpoint: refused with the reason, the first endpoint is kept
      const refused = rightClick(el('iface:access:Et1'));
      await tick();
      check(
        'right-clicking an incompatible endpoint creates nothing: a short message says why, and the first endpoint stays chosen',
        refused.defaultPrevented && app.connecting && /Not connected: port “access:Et1” already has a cable/.test(toastText()) && cls('iface:access:Et3') === 'conn-source' && !md().dirty && md().canUndo() === null,
        toastText(),
      );
      // Esc cancels
      doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      check('Esc cancels an unfinished connection: no line, no marks, nothing added', !app.connecting && !q('#conn-line') && !q('#canvas.connecting') && cls('iface:access:Et3') === 'conn-start' && (q('#connect-bar') as HTMLElement).hidden && !md().dirty);
      // switching views cancels too
      rightClick(el('iface:access:Et3'));
      app.setView('logical');
      const cancelledBySwitch = !app.connecting && !q('#conn-line');
      app.setView('physical');
      check('switching views clears an unfinished connection safely', cancelledBySwitch && !app.connecting);
      // second right-click on a compatible endpoint: a new link in the Edit tab, not yet in the model
      rightClick(el('iface:access:Et3'));
      rightClick(el('device:nms'));
      await tick();
      const idIn = q('#draft-id') as HTMLInputElement | null;
      const draftText = (q('#side-body') as HTMLElement).textContent || '';
      const create = q('#draft-create') as HTMLButtonElement | null;
      check(
        'the second right-click opens a new physical link in the Edit tab with both ends filled in (the device end stays the whole device) and the ID field focused; nothing is added before it is created',
        !app.connecting && !!idIn && doc.activeElement === idIn && idIn.value === 'access-nms' && /New physical link/.test(draftText) && /interface access Et3/.test(draftText) && /device nms/.test(draftText) && /Not in the model yet/.test(draftText) &&
          !!create && !create.disabled && !md().dirty && md().canUndo() === null && !/access-nms/.test(app.exportText()),
        draftText.slice(0, 300),
      );
      // an invalid ID keeps Create disabled, with the reason; a valid one enables it
      idIn!.value = 'bad id';
      idIn!.dispatchEvent(new Event('input', { bubbles: true }));
      const badId = create!.disabled && /An ID uses letters/.test(q('#draft-err-id')!.textContent || '') && idIn!.getAttribute('aria-invalid') === 'true';
      idIn!.value = 'l-access-nms';
      idIn!.dispatchEvent(new Event('input', { bubbles: true }));
      const goodId = !create!.disabled && (q('#draft-err-id')!.textContent || '') === '';
      click('#draft-create');
      await tick();
      const y = app.exportText();
      check(
        'Create adds the link with stable references (one undo step), selects it and draws it; the uncabled-port chip becomes a cabled port',
        badId && goodId && /- \{id: l-access-nms, a: "access:Et3", b: nms\}/.test(y) && md().valid && md().canUndo() === 'Add link l-access-nms' && app.session!.state.selected === 'link:l-access-nms' &&
          !!q('#viewport g.link[data-ref="link:l-access-nms"]') && !q('#viewport g.port-chip[data-ref="iface:access:Et3"]') && !!q('#viewport rect.port[data-ref="iface:access:Et3"]') && md().dirty,
        y.split('\n').filter((l) => /l-access-nms/.test(l)).join(' / '),
      );
      app.undo();
      check('undo removes the new link again; the port is an uncabled chip again', !/l-access-nms/.test(app.exportText()) && !!q('#viewport g.port-chip[data-ref="iface:access:Et3"]') && !md().dirty);
      // the keyboard equivalent: select an endpoint, C, pick the second endpoint in the bar
      app.select('iface:access:Et4');
      doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', bubbles: true }));
      await tick();
      const pick = q('#connect-pick') as HTMLSelectElement;
      const options = Array.prototype.map.call(pick.options, (o: HTMLOptionElement) => o.value) as string[];
      const kb = app.connecting && doc.activeElement === pick && options.indexOf('device:nms') >= 0 && options.indexOf('iface:access:Et1') < 0 && options.indexOf('iface:access:Et4') < 0;
      pick.value = 'device:nms';
      pick.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      await tick();
      const kbDraft = !!q('#draft-id') && doc.activeElement === q('#draft-id');
      (q('#draft-id') as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await tick();
      check(
        'keyboard: C on a selected device or interface starts a connection and focuses the list of compatible endpoints; Enter opens the draft; Esc in the draft discards it (nothing added)',
        kb && kbDraft && !q('#draft-id') && !md().dirty && /discarded; nothing was added/.test(toastText()),
        `${kb} ${kbDraft} ${options.length}`,
      );

      // logical view: every logical interface, and relations between them
      app.loadExampleNamed('datacenter-evpn.yaml');
      app.setView('logical');
      await tick();
      const vchips = (Array.prototype.map.call(doc.querySelectorAll('#viewport g.logical-chip'), (e: Element) => e.getAttribute('data-ref')) as string[]).sort();
      check(
        'logical view: every logical interface of a shown device is drawn and selectable (loopbacks as rows, virtual and tunnel interfaces as chips), also without a relation',
        vchips.indexOf('iface:leaf1:Vlan100') >= 0 && vchips.indexOf('iface:leaf1:Vxlan1') >= 0 && !!q('#viewport g.loop-chip[data-ref^="iface:leaf1:"]') && !q('#viewport [data-endpoint][data-ref="iface:leaf1:Et1"]') && drawnProblems().length === 0,
        vchips.join() + ' loop=' + !!q('#viewport g.loop-chip[data-ref^="iface:leaf1:"]') + ' et1=' + !!q('#viewport [data-endpoint][data-ref="iface:leaf1:Et1"]') + ' ' + drawnProblems().slice(0, 3).join('; '),
      );
      // a relation needs different devices
      rightClick(el('device:leaf1'));
      rightClick(el('iface:leaf1:Vlan100'));
      await tick();
      const selfRefused = app.connecting && /same device/.test(toastText());
      doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      // two relations between the same logical interfaces
      const relate = async (id: string, protocol: string, label: string): Promise<{ disabled: boolean; dup: string }> => {
        rightClick(el('iface:leaf1:Vlan100'));
        rightClick(el('iface:leaf2:Vlan100'));
        await tick();
        const set = (k: string, v: string): void => {
          const i = q('#draft-' + k) as HTMLInputElement;
          i.value = v;
          i.dispatchEvent(new Event('input', { bubbles: true }));
        };
        const emptyProtocol = (q('#draft-create') as HTMLButtonElement).disabled && /Required: choose or type the protocol/.test(q('#draft-err-protocol')!.textContent || '');
        set('id', id);
        set('protocol', protocol);
        set('label', label);
        const r = { disabled: (q('#draft-create') as HTMLButtonElement).disabled || !emptyProtocol, dup: q('#draft-err-ends')!.textContent || '' };
        if (!r.disabled) click('#draft-create');
        await tick();
        return r;
      };
      const r1 = await relate('bgp-vlan-a', 'bgp', 'tenant A');
      const r2dup = await relate('bgp-vlan-b', 'bgp', 'tenant A');
      const dupKept = !!q('#draft-id');
      const setLabel = (v: string): void => {
        const i = q('#draft-label') as HTMLInputElement;
        i.value = v;
        i.dispatchEvent(new Event('input', { bubbles: true }));
      };
      setLabel('tenant B');
      const r2ok = !(q('#draft-create') as HTMLButtonElement).disabled;
      click('#draft-create');
      await tick();
      const m = md().result.model!;
      const both = ['bgp-vlan-a', 'bgp-vlan-b'].map((x) => m.index.relations.get(x));
      check(
        'a logical interface can take part in several relations: a second relation between the same interfaces is refused only while it repeats the first (same protocol, label, direction), and allowed with another label',
        selfRefused && !r1.disabled && r2dup.disabled && /The same relation already exists \(“bgp-vlan-a”/.test(r2dup.dup) && dupKept && r2ok && both.every((r) => !!r && r.endpoints.map((e) => e.device + ':' + e.iface).join() === 'leaf1:Vlan100,leaf2:Vlan100') && md().valid,
        `${selfRefused} ${JSON.stringify(r1)} ${JSON.stringify(r2dup)} ${r2ok}`,
      );
      // both are drawn separately and selectable, editable, exported and reloaded
      const drawnA = !!q('#viewport g.rel[data-ref="relation:bgp-vlan-a"]') && !!q('#viewport g.rel[data-ref="relation:bgp-vlan-b"]');
      app.select('relation:bgp-vlan-b');
      await tick();
      await setField('#side-body [data-p=\'["relations",' + md().findEntity('relation', 'bgp-vlan-b')!.index + ',"description"]\']', 'second session on the same VLAN interfaces');
      const svgText = app.exportSvg();
      const back = ModelDoc.fromText(app.exportText(), 'x.yaml', 'file').doc as ModelDoc;
      const bm = back.result.model!;
      check(
        'two relations on the same interfaces are drawn as separate lanes, each selectable and editable; both are in the SVG export and survive export → reload',
        drawnA && app.session!.state.selected === 'relation:bgp-vlan-b' && /data-ref="relation:bgp-vlan-a"/.test(svgText) && /data-ref="relation:bgp-vlan-b"/.test(svgText) && !/id="conn-line"|class="[^"]*conn-(start|source|ok|no)/.test(svgText) &&
          back.valid && bm.index.relations.get('bgp-vlan-a')!.label === 'tenant A' && bm.index.relations.get('bgp-vlan-b')!.description === 'second session on the same VLAN interfaces',
        `${drawnA} ${app.session!.state.selected}`,
      );
      md().markSaved();
    }

    // ------------------------------------------------ Help: User Manual and License
    {
      app.mdoc && app.mdoc.markSaved();
      app.loadExample(0);
      app.setView('physical');
      await tick();
      const helpBtn = q('#help-btn') as HTMLButtonElement;
      const dlg = q('#modal') as HTMLDialogElement;
      const key = (target: Element, k: string): void => {
        target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
      };
      // the menu: Analyze, then Simulate, then Help, reached with the arrow keys like every menu
      click('#analyze-btn');
      key(q('#analyze-menu') as HTMLElement, 'ArrowRight');
      await tick();
      const simNext = !(q('#simulate-menu') as HTMLElement).hidden && (q('#simulate-btn') as HTMLElement).getAttribute('aria-expanded') === 'true';
      key(q('#simulate-menu') as HTMLElement, 'ArrowRight');
      await tick();
      const viaArrow = simNext && !(q('#help-menu') as HTMLElement).hidden && helpBtn.getAttribute('aria-expanded') === 'true' && doc.activeElement === q('#btn-manual');
      const entries = textsOf('#help-menu button');
      key(q('#help-menu') as HTMLElement, 'Escape');
      await tick();
      check(
        'the Simulate menu right after Analyze, then Help: User Manual and License, reached with the arrow keys; Esc closes it and returns to its button',
        viaArrow && entries.join('|') === 'User Manual|License' && (q('#help-menu') as HTMLElement).hidden && doc.activeElement === helpBtn,
        `${viaArrow} ${entries.join('|')}`,
      );

      // User Manual: a large dialog, its text focused and scrolling inside itself, the screenshots embedded and decodable
      click('#help-btn');
      click('#btn-manual');
      await tick(20);
      const man = q('#modal .manual') as HTMLElement;
      const imgs = Array.prototype.slice.call(doc.querySelectorAll('#modal .manual img')) as HTMLImageElement[];
      const decoded = await Promise.all(
        imgs.map(
          (i) =>
            new Promise<boolean>((done) => {
              // loaded from its data: URL, with the size the manual gives it (a broken image fails; nothing waits forever)
              const im = new Image();
              im.onload = () => done(im.naturalWidth === Number(i.getAttribute('width')) && im.naturalHeight === Number(i.getAttribute('height')));
              im.onerror = () => done(false);
              setTimeout(() => done(false), 5000);
              im.src = i.src;
            }),
        ),
      );
      const secs = textsOf('#modal .man-sec > h3').join(' | ');
      const topics = [/Open or create a model/, /Save or export/, /Physical and Logical/, /light or dark theme/, /Find and filter/, /Select and edit/, /Create connections/, /Auto-arrange/];
      const r = dlg.getBoundingClientRect();
      const root = doc.documentElement;
      const fits = r.left >= 0 && r.top >= 0 && r.right <= root.clientWidth + 0.5 && r.bottom <= root.clientHeight + 0.5 && root.scrollHeight <= root.clientHeight && root.scrollWidth <= root.clientWidth;
      const scrolls = man.scrollHeight > man.clientHeight && getComputedStyle(man).overflowY === 'auto';
      check(
        'Help → User Manual: a large dialog titled "NetAtlas User Manual" with ×, Close and Esc; its text has the focus and scrolls inside the dialog; every basic task has a section; the screenshots are embedded data: images that decode, each with a caption and alt text',
        dlg.open && app.helpOpen === 'manual' && dlg.getAttribute('aria-labelledby') === 'modal-title' && (q('#modal-title') as HTMLElement).textContent === 'NetAtlas User Manual' &&
          !!q('#modal .modal-x[aria-label="Close"]') && !!q('#modal [data-value="close"]') && doc.activeElement === man &&
          topics.every((t) => t.test(secs)) && imgs.length >= 8 && decoded.every(Boolean) &&
          imgs.every((i) => /^data:image\/webp;base64,/.test(i.src) && !!i.alt && !!(i.closest('figure') as HTMLElement).querySelector('figcaption')) &&
          fits && scrolls && r.width > root.clientWidth * 0.6,
        `${secs} // ${imgs.length} images, decoded ${decoded.filter(Boolean).length}, fits ${fits}, scrolls ${scrolls}, focus ${doc.activeElement && doc.activeElement.className}`,
      );
      // the contents list scrolls to a section and puts the focus on its heading; the page's address does not change
      const hash = location.hash;
      man.scrollTop = 0;
      click('#modal [data-man-goto="man-arrange"]');
      await tick();
      const toArrange = doc.activeElement === q('#man-h-arrange') && man.scrollTop > 0 && location.hash === hash;
      // keys typed in the dialog never act on the page behind it (L would switch to the logical view)
      key(man, 'l');
      key(man, 'a');
      await tick();
      const behind = app.session!.state.view === 'physical' && !app.mdoc!.dirty;
      dlg.dispatchEvent(new Event('cancel', { cancelable: true }));
      await tick();
      check(
        'User Manual: the contents list moves to a section; the page’s shortcuts are off while it is open; Esc closes it and the focus returns to the Help button',
        toArrange && behind && !dlg.open && app.helpOpen === null && doc.activeElement === helpBtn,
        `${toArrange} ${behind} ${dlg.open} ${doc.activeElement && doc.activeElement.id}`,
      );

      // License: Apache License, Version 2.0, and the full LICENSE text embedded (no link to load anything)
      click('#help-btn');
      click('#btn-license');
      await tick(20);
      const lic = q('#modal .license') as HTMLElement;
      const full = q('#modal .license-text') as HTMLElement;
      const licText = full ? full.textContent || '' : '';
      const smallDlg = dlg.getBoundingClientRect().width <= 562;
      const named = /licensed under the Apache License, Version 2\.0 \(SPDX: Apache-2\.0\)/.test(lic.textContent || '');
      const focusClose = doc.activeElement === q('#modal [data-value="close"]');
      (q('#modal .license-full') as HTMLDetailsElement).open = true;
      await tick();
      const fullShown = full.getBoundingClientRect().height > 50 && full.scrollHeight > full.clientHeight;
      click('#modal .modal-x');
      await tick();
      check(
        'Help → License: a small dialog that names the Apache License, Version 2.0, with the full LICENSE text embedded (scrolling in place, no links); × closes it and the focus returns to the Help button',
        named && smallDlg && focusClose && /^\s*Apache License\n\s*Version 2\.0, January 2004/.test(licText) && /END OF TERMS AND CONDITIONS/.test(licText) && licText.length > 10000 &&
          !lic.querySelector('a') && fullShown && !dlg.open && doc.activeElement === helpBtn,
        `${named} ${smallDlg} ${focusClose} ${licText.length} ${fullShown} ${dlg.open}`,
      );
      // without a model both entries work as well
      app.closeModel();
      click('#help-btn');
      click('#btn-license');
      await tick(20);
      const noModel = dlg.open && app.helpOpen === 'license';
      click('#modal [data-value="close"]');
      await tick();
      check('Help works without a model too (its entries are never disabled)', noModel && !dlg.open && !(q('#btn-manual') as HTMLButtonElement).disabled && !(q('#btn-license') as HTMLButtonElement).disabled);
    }

    // ------------------------------------------------ quick actions in the object list
    {
      const md = (): ModelDoc => app.mdoc as ModelDoc;
      const fresh = async (): Promise<void> => {
        app.mdoc && app.mdoc.markSaved();
        app.loadExample(0);
        app.setView('physical');
        expandOutline();
        await tick();
      };
      /** a press with the mouse: pointerdown (where the editor acts) and the click after it */
      const press = (b: Element): void => {
        b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 }));
        (b as HTMLElement).click();
      };
      const quickBtn = (act: string, kind: string, index: number): HTMLElement | null => q(`#outline-body .ol-quick [data-act="${act}"][data-kind="${kind}"][data-index="${index}"]`);
      await fresh();
      app.select('device:hq-rtr1');
      await tick();
      {
        // every row has the pair, named after the action and the object, and like the Edit tab's buttons;
        // shown only for the row under the pointer or with the keyboard focus (on a touch screen: the selected row)
        const rows = Array.prototype.slice.call(doc.querySelectorAll('#outline-body .ol-row')) as HTMLElement[];
        const bad: string[] = [];
        const touch = (doc.defaultView as Window).matchMedia('(hover: none)').matches;
        for (const row of rows) {
          const it = row.querySelector('.ol-item') as HTMLElement;
          const kind = it.getAttribute('data-kind') || '';
          const id = it.getAttribute('title') || '';
          const bs = Array.prototype.slice.call(row.querySelectorAll('.ol-quick button')) as HTMLElement[];
          if (bs.length !== 2 || bs[0].getAttribute('data-act') !== 'dup-entity' || bs[1].getAttribute('data-act') !== 'del-entity') bad.push(`${id}: not Duplicate and Delete`);
          else if (bs[0].getAttribute('aria-label') !== `Duplicate ${kind} ${id}` || bs[1].getAttribute('aria-label') !== `Delete ${kind} ${id}`) bad.push(`${id}: named ${bs.map((b) => b.getAttribute('aria-label')).join(', ')}`);
          if (it.contains(bs[0])) bad.push(`${id}: the actions are inside the entry`);
          const shown = getComputedStyle(row.querySelector('.ol-quick') as HTMLElement).display !== 'none';
          if (shown !== (touch && row.classList.contains('current'))) bad.push(`${id}: shown=${shown}`);
        }
        check(
          'object list: each row has Duplicate and Delete beside (not inside) its entry, named with action and object; hidden unless the row is hovered, focused or (touch) selected',
          rows.length > 30 && !bad.length,
          `${rows.length} rows; ${bad.slice(0, 5).join('; ')}`,
        );
        // the rules that show them: hover (pointer devices), keyboard focus, and the selected row on touch screens
        const css = Array.prototype.map.call(doc.querySelectorAll('style'), (s: Element) => s.textContent).join('\n');
        check(
          'the quick actions are shown by hover, by keyboard focus, and on touch screens for the selected row',
          /\.ol-quick \{ display: none;/.test(css) && /@media \(hover: hover\) \{ \.ol-row:hover \.ol-quick \{ display: inline-flex; \} \}/.test(css) && /\.ol-row:focus-within \.ol-quick, \.ol-row\.acting \.ol-quick \{ display: inline-flex; \}/.test(css) && /@media \(hover: none\) \{ \.ol-row\.current \.ol-quick \{ display: inline-flex; \} \}/.test(css),
        );
      }
      {
        // Duplicate from the row of another object: the copy is added and selected, exactly as the Edit tab does it; the row's own select never runs
        const before = md().exportText();
        const count = md().entities('device').length;
        const fw = md().entities('device').findIndex((e) => e.id === 'hq-fw');
        press(quickBtn('dup-entity', 'device', fw) as HTMLElement);
        await tick();
        const viaQuick = md().exportText();
        const selQuick = app.session!.state.selected;
        const dirty = md().dirty && doc.body.getAttribute('data-dirty') === 'true';
        app.undo();
        await tick();
        const undone = md().exportText() === before;
        app.redo();
        await tick();
        const redone = md().exportText() === viaQuick;
        // the same through the Edit tab
        await fresh();
        app.select('device:hq-fw');
        click('[data-tab="edit"]');
        await tick();
        press(q('#side-body .insp-actions [data-act="dup-entity"]') as HTMLElement);
        await tick();
        check(
          'quick Duplicate: the same copy as the Edit tab’s Duplicate (new id, selected), marks the model modified, one undo step, redo; it never selects the row it sits on',
          md().entities('device').length === count + 1 && viaQuick === md().exportText() && selQuick === app.session!.state.selected && selQuick === 'device:hq-fw2' && dirty && undone && redone,
          `${selQuick} ${app.session!.state.selected} ${dirty} ${undone} ${redone}`,
        );
      }
      {
        // Delete: the Edit tab's confirmation; Cancel changes nothing (not even the selection), Delete removes it, undo brings it back
        await fresh();
        app.select('device:hq-rtr1');
        await tick();
        const before = md().exportText();
        const i2 = md().entities('device').findIndex((e) => e.id === 'hq-rtr2');
        press(quickBtn('del-entity', 'device', i2) as HTMLElement);
        await tick(10);
        const asked = (q('#modal[open] #modal-title') || { textContent: '' }).textContent === 'Delete device “hq-rtr2”?';
        await answerDialog('cancel');
        const kept = md().exportText() === before && app.session!.state.selected === 'device:hq-rtr1' && !md().dirty;
        press(quickBtn('del-entity', 'device', i2) as HTMLElement);
        await answerDialog('delete');
        await tick();
        const gone = !md().entities('device').some((e) => e.id === 'hq-rtr2') && md().dirty && app.session!.state.selected === null;
        const viaQuick = md().exportText();
        app.undo();
        await tick();
        const back = md().exportText() === before;
        await fresh();
        app.select('device:hq-rtr2');
        click('[data-tab="edit"]');
        await tick();
        press(q('#side-body .insp-actions [data-act="del-entity"]') as HTMLElement);
        await answerDialog('delete');
        await tick();
        check(
          'quick Delete: asks first like the Edit tab (Cancel keeps model and selection), deletes the same way, clears the selection, marks the model modified, and can be undone',
          asked && kept && gone && back && md().exportText() === viaQuick,
          `${asked} ${kept} ${gone} ${back}`,
        );
      }
      {
        // every kind of object: the quick actions give exactly what the Edit tab's buttons give
        const bad: string[] = [];
        for (const kind of ['device', 'link', 'network', 'relation', 'group', 'protocol'] as const) {
          for (const act of ['dup-entity', 'del-entity']) {
            await fresh();
            const b = quickBtn(act, kind, 0);
            if (!b) {
              bad.push(`${kind}: no ${act}`);
              continue;
            }
            press(b);
            if (act === 'del-entity') await answerDialog('delete');
            await tick();
            const viaQuick = md().exportText();
            await fresh();
            click(`#outline-body .ol-item[data-kind="${kind}"][data-index="0"]`);
            click('[data-tab="edit"]');
            await tick();
            const e = q(`#side-body .insp-actions [data-act="${act}"]`);
            if (!e) {
              bad.push(`${kind}: the Edit tab has no ${act}`);
              continue;
            }
            press(e);
            if (act === 'del-entity') await answerDialog('delete');
            await tick();
            if (md().exportText() !== viaQuick) bad.push(`${kind}: ${act} differs from the Edit tab`);
          }
        }
        check('quick actions on every kind of object (device, link, network, relation, group, protocol) do exactly what the Edit tab’s Duplicate and Delete do', !bad.length, bad.join('; '));
      }
      {
        // with the keyboard: Enter on a focused quick action acts (a click without pointerdown), and the focus stays in the list
        await fresh();
        const fw = md().entities('device').findIndex((e) => e.id === 'hq-fw');
        const b = quickBtn('dup-entity', 'device', fw) as HTMLElement;
        // (a keyboard user reaches it from its row, which shows it while the row has the focus; checked with real keys in test/quick-actions.test.mjs)
        (b.parentElement as HTMLElement).style.display = 'inline-flex';
        b.focus();
        b.click();
        await tick();
        const focusAfter = doc.activeElement as HTMLElement | null;
        check(
          'Duplicate used from the keyboard: the copy is selected, its outline row in view, and the cursor in its first field (the ID) with the proposed id selected',
          !!focusAfter && focusAfter.getAttribute('data-t') === 'id' && (focusAfter as HTMLInputElement).value === 'hq-fw2' && (focusAfter as HTMLInputElement).selectionStart === 0 && (focusAfter as HTMLInputElement).selectionEnd === 6 && app.session!.state.selected === 'device:hq-fw2' && !!q('#outline-body .ol-item.active[data-ref="device:hq-fw2"]'),
          focusAfter ? `${focusAfter.className} ${focusAfter.getAttribute('data-t')}` : 'none',
        );
        md().markSaved();
      }
    }

    // ------------------------------------------------ Edit and Details read alike
    {
      app.loadExample(0);
      app.select('device:hq-rtr1');
      click('[data-tab="edit"]');
      await tick();
      const editGroups = textsOf('#side-body .fgroup > .fgroup-title').join('|');
      const editHead = !!q('#side-body .insp-head .badge') && !!q('#side-body .insp-head .ih-status');
      const buttons = textsOf('#side-body .insp-actions .ib-label').join('|');
      click('[data-tab="details"]');
      await tick();
      const detGroups = textsOf('#side-body .fgroup > .fgroup-title').join('|');
      const detHead = !!q('#side-body .insp-head .badge') && !!q('#side-body .insp-head .ih-status');
      const card = (sel: string): string => {
        const e = q(sel);
        if (!e) return '';
        const cs = doc.defaultView!.getComputedStyle(e);
        return `${cs.borderTopStyle} ${cs.borderTopLeftRadius}`;
      };
      check(
        'Edit and Details share the object header and present their content in the same titled cards (Edit: Identity, Placement, Protocols, Services, Simulation with its count, Notes; Details: Overview and its sections); Duplicate and Delete keep their names',
        editHead && detHead && /^Identity\|Placement\|Protocols \(routing services\)\|Network policy\|Services\|Simulation \(\d+\)\|Notes/.test(editGroups) && /^Overview\|Physical interfaces/.test(detGroups) && buttons === 'Duplicate|Delete' && card('#side-body .fgroup') === 'solid 9px' && doc.documentElement.scrollHeight <= doc.documentElement.clientHeight + 1,
        editGroups + ' // ' + detGroups,
      );
      click('[data-tab="legend"]');
    }

    // ---- ports: relations and links attached to the interfaces they reference, measured with real font metrics,
    // in both themes, in the exported SVG, and with the pointer on them
    {
      app.loadExampleNamed('long-labels.yaml');
      app.setView('logical');
      await tick(30);
      const vp = q('#viewport') as unknown as SVGGElement;
      type P = { x: number; y: number };
      type R = { x: number; y: number; w: number; h: number };
      const num = (e: Element, k: string): number => parseFloat(e.getAttribute(k) || 'NaN');
      const pts = (g: Element): P[] =>
        ((g.querySelector('.hit') as Element).getAttribute('d') || '')
          .slice(1)
          .split('L')
          .map((s) => s.trim().split(' ').map(Number))
          .map(([x, y]) => ({ x, y }));
      const portRects = (root: ParentNode, ref: string): R[] => Array.prototype.map.call(root.querySelectorAll(`rect.lport[data-ref="${ref}"]`), (r: Element) => ({ x: num(r, 'x'), y: num(r, 'y'), w: num(r, 'width'), h: num(r, 'height') })) as R[];
      const inAny = (p: P, rs: R[]): boolean => rs.some((r) => p.x >= r.x - 0.6 && p.x <= r.x + r.w + 0.6 && p.y >= r.y - 0.6 && p.y <= r.y + r.h + 0.6);
      /** GRE and OSPF of the branch router: from the port of Tunnel10 to the firewall's tunnel.10; Tunnel20 has none */
      const bound = (root: ParentNode): boolean =>
        ['gre-br', 'ospf-br'].every((id) => {
          const g = root.querySelector(`g.rel[data-ref="relation:${id}"]`);
          if (!g) return false;
          const p = pts(g);
          const a = p[0];
          const b = p[p.length - 1];
          const t10 = portRects(root, 'iface:br-rtr:Tunnel10');
          const fw = portRects(root, 'iface:fw:tunnel.10');
          return (inAny(a, t10) && inAny(b, fw)) || (inAny(b, t10) && inAny(a, fw));
        }) && portRects(root, 'iface:br-rtr:Tunnel20').length === 0;
      check('ports: in long-labels.yaml the branch router\'s GRE and OSPF end at the port of Tunnel10 (and at the firewall\'s tunnel.10); Tunnel20 has no port', bound(vp));
      // with the browser's fonts: no end label over other text, no line through an end label
      const segHit = (a: P, b: P, r: R): boolean => {
        let t0 = 0;
        let t1 = 1;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const clip = (p: number, qq: number): boolean => {
          if (p === 0) return qq >= 0;
          const t = qq / p;
          if (p < 0) {
            if (t > t1) return false;
            if (t > t0) t0 = t;
          } else {
            if (t < t0) return false;
            if (t < t1) t1 = t;
          }
          return true;
        };
        return clip(-dx, a.x - r.x) && clip(dx, r.x + r.w - a.x) && clip(-dy, a.y - r.y) && clip(dy, r.y + r.h - a.y) && t0 <= t1;
      };
      const labelClashes = (root: SVGGElement): string[] => {
        const out: string[] = [];
        const texts = Array.prototype.slice.call(root.querySelectorAll('text')) as SVGTextElement[];
        const rects = texts.map((t) => {
          const b = t.getBBox();
          return { x: b.x, y: b.y, w: b.width, h: b.height };
        });
        const lanes = Array.prototype.map.call(root.querySelectorAll('g.rel'), (g: Element) => ({ ref: g.getAttribute('data-ref'), pts: pts(g) })) as Array<{ ref: string; pts: P[] }>;
        texts.forEach((t, i) => {
          if (!t.classList.contains('end-label')) return;
          const a = rects[i];
          rects.forEach((b, j) => {
            if (j !== i && a.x + 1 < b.x + b.w && b.x + 1 < a.x + a.w && a.y + 1 < b.y + b.h && b.y + 1 < a.y + a.h) out.push(`${t.textContent} / ${texts[j].textContent}`);
          });
          const inner = { x: a.x + 0.5, y: a.y + 0.5, w: a.w - 1, h: a.h - 1 };
          for (const l of lanes) for (let k = 0; k + 1 < l.pts.length; k++) if (segHit(l.pts[k], l.pts[k + 1], inner)) out.push(`${t.textContent} crossed by ${l.ref}`);
        });
        return out;
      };
      const clashLong = labelClashes(vp);
      check('ports: with the browser\'s fonts no end label covers other text or is crossed by a line (long-labels.yaml)', clashLong.length === 0 && !!vp.querySelector('text.end-label'), clashLong.slice(0, 4).join(' | '));
      app.loadExampleNamed('port-bindings.yaml');
      app.setView('logical');
      await tick(30);
      const clashPb = labelClashes(vp);
      check('ports: … and in the stress example (port-bindings.yaml)', clashPb.length === 0 && vp.querySelectorAll('text.end-label').length >= 10, clashPb.slice(0, 4).join(' | '));

      // both themes: the marks of ports, end labels and aggregates have the contrast WCAG 2.2 AA asks for
      const hex = (s: string): string => {
        const m = /rgba?\(([^)]+)\)/.exec(s);
        if (!m) return s.trim().toLowerCase();
        return '#' + m[1].split(',').slice(0, 3).map((v) => Math.round(parseFloat(v)).toString(16).padStart(2, '0')).join('');
      };
      const html = doc.documentElement;
      const before = html.getAttribute('data-theme');
      const themeRows: string[] = [];
      let themesOk = true;
      for (const theme of ['light', 'dark']) {
        html.setAttribute('data-theme', theme);
        app.setView('logical');
        for (let n = 0; n < 40 && !q('#viewport rect.lport'); n++) await tick(10);
        const canvas = hex(getComputedStyle(html).getPropertyValue('--canvas'));
        // (read at once: a computed style is live, and empty once its element is gone)
        const cs = (sel: string, prop: 'fill' | 'stroke'): string | undefined => {
          const e = q(sel);
          return e ? hex(getComputedStyle(e)[prop]) : undefined;
        };
        const port = cs('#viewport rect.lport:not(.dev-port)', 'fill');
        const devPort = cs('#viewport rect.lport.dev-port', 'stroke');
        const label = cs('#viewport text.end-label', 'fill');
        const src = cs('#viewport text.end-label tspan[data-field="source"]', 'fill');
        app.setView('physical');
        for (let n = 0; n < 40 && !q('#viewport rect.lag-mark'); n++) await tick(10);
        const pairs: Array<[string, string | undefined, number]> = [
          ['port', port, 3],
          ['device-level port', devPort, 3],
          ['end label', label, 4.5],
          ['src line', src, 4.5],
          ['LAG bracket', cs('#viewport rect.lag-mark', 'stroke'), 3],
          ['LAG name', cs('#viewport text.lag-label', 'fill'), 4.5],
          ['device end', cs('#viewport rect.port.dev-end', 'stroke'), 3],
        ];
        for (const [what, color, min] of pairs) {
          const c = color ? contrast(color, canvas) : 0;
          if (!(c >= min)) themesOk = false;
          themeRows.push(`${theme} ${what} ${color} ${c.toFixed(2)}`);
        }
      }
      check('ports: in the light and the dark theme, ports, aggregate brackets and device-level ends have 3:1 against the diagram, end labels and aggregate names 4.5:1', themesOk, themeRows.filter((r) => /0\.00|\b[0-2]\.\d\d$/.test(r)).join(' | ') || themeRows.slice(0, 3).join(' | '));

      // the exported SVG, in either theme: the same bindings, with the theme's colours written into the file
      app.loadExampleNamed('long-labels.yaml');
      app.setView('logical');
      const exportRows: string[] = [];
      let exportOk = true;
      for (const theme of ['light', 'dark']) {
        html.setAttribute('data-theme', theme);
        await tick(20);
        const text = app.exportSvg();
        const parsed = new DOMParser().parseFromString(text, 'image/svg+xml').documentElement;
        const p = parsed.querySelector('rect.lport[data-ref="iface:br-rtr:Tunnel10"]');
        const fill = p ? hex(p.getAttribute('fill') || '') : '';
        const want = hex(getComputedStyle(html).getPropertyValue('--text'));
        const ok = bound(parsed) && fill === want && !/hover-hl/.test(text);
        if (!ok) exportOk = false;
        exportRows.push(`${theme}: bound ${bound(parsed)} fill ${fill} want ${want}`);
      }
      check('ports: the exported SVG (light and dark) attaches GRE and OSPF to the port of Tunnel10 as on screen, and carries the theme\'s colour of the ports', exportOk, exportRows.join(' | '));
      if (before === null) html.removeAttribute('data-theme');
      else html.setAttribute('data-theme', before);
      await tick(20);

      // the pointer on a port marks its interface's entry and every relation attached to it, and nothing at Tunnel20
      const svgEl = q('#canvas') as unknown as SVGSVGElement;
      const t10port = q('#viewport rect.lport[data-ref="iface:br-rtr:Tunnel10"]') as unknown as Element;
      t10port.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 1 }));
      await tick(10);
      const hov = (sel: string): boolean => !!q(sel) && (q(sel) as unknown as Element).classList.contains('hover-hl');
      const pointed = hov('#viewport g.rel[data-ref="relation:gre-br"]') && hov('#viewport g.rel[data-ref="relation:ospf-br"]') && hov('#viewport g.if-entry[data-ref="iface:br-rtr:Tunnel10"]') && !hov('#viewport g.if-entry[data-ref="iface:br-rtr:Tunnel20"]') && !hov('#viewport g.rel[data-ref="relation:bgp-br"]');
      svgEl.dispatchEvent(new PointerEvent('pointerleave', { pointerId: 1 }));
      await tick(10);
      const cleared = !vp.querySelector('.hover-hl');
      check('ports: pointing at the port of Tunnel10 marks its entry and its relations (GRE, OSPF), not Tunnel20 or the device-level ones; leaving clears the marks', pointed && cleared);
      // … and pointing at a relation in the Objects list marks the interfaces at its ends in the diagram
      const item = q('#outline .ol-item[data-ref="relation:ospf-br"]');
      if (item) item.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerId: 1 }));
      await tick(10);
      const listMarks = hov('#viewport rect.lport[data-ref="iface:br-rtr:Tunnel10"]') && hov('#viewport text.end-label[data-ref="iface:fw:tunnel.10"]') && hov('#viewport g.rel[data-ref="relation:ospf-br"]');
      (q('#outline') as HTMLElement).dispatchEvent(new PointerEvent('pointerleave', { pointerId: 1 }));
      await tick(10);
      check('ports: pointing at a relation in the Objects list marks it and the ports and end labels of the interfaces at its ends', !!item && listMarks && !vp.querySelector('.hover-hl'));
      // selecting it: the Edit tab marks its two ends and says which port each is drawn from
      app.select('relation:ospf-br');
      click('[data-tab="edit"]');
      await tick(20);
      const ends = Array.prototype.map.call(doc.querySelectorAll('#side-body .end-mark .ep-bind'), (e: Element) => e.textContent || '') as string[];
      const selHl = (q('#viewport rect.lport[data-ref="iface:br-rtr:Tunnel10"]') as unknown as Element).classList.contains('hl') && (q('#viewport g.if-entry[data-ref="iface:fw:tunnel.10"]') as unknown as Element).classList.contains('hl');
      check(
        'ports: a selected relation highlights the interfaces at both ends in the diagram, and the Edit tab marks its two endpoints with the port each is drawn from',
        ends.length === 2 && /Tunnel10 on br-rtr/.test(ends.join(' ')) && /tunnel\.10 on fw/.test(ends.join(' ')) && selHl,
        ends.join(' | '),
      );
      app.select(null);
      click('[data-tab="legend"]');
    }

    // ------------------------------------------------ the device model: VPN gateway, Security gateway, Systems, both themes
    {
      const html = doc.documentElement;
      const before = html.getAttribute('data-theme');
      for (const theme of ['light', 'dark']) {
        html.setAttribute('data-theme', theme);
        app.loadExampleNamed('cross-domain.yaml');
        app.setView('physical');
        await tick(20);
        app.select('device:cdg');
        click('[data-tab="edit"]');
        await tick(20);
        const side = q('#side-body') as HTMLElement;
        const impl = side.querySelector('select[data-key="implementation"]') as HTMLSelectElement | null;
        check(
          `${theme}: a Security gateway's Edit tab: Domain separation built in (no remove), its implementation chosen, two domains, the permitted direction, its transfer profile and its rule; management interfaces apart`,
          /Domain separation \(built in\)/.test(side.textContent || '') && !!impl && impl.value === 'protocol_break' && side.querySelectorAll('.domain-card').length === 2 && side.querySelectorAll('.profile-card').length === 1 && side.querySelectorAll('.rule-card').length === 1 &&
            side.querySelectorAll('.sep-dirs input:checked').length === 1 && /Management interfaces/.test(side.textContent || '') && !side.querySelector('[data-act="disable-service"][data-svc="separation"]'),
          (side.textContent || '').slice(0, 200),
        );
        const drawn = Array.prototype.map.call(doc.querySelectorAll('#viewport text'), (e: Element) => e.textContent || '').join('|');
        check(`${theme}: the gateway's ports say their domain and the management port says so, in text`, /domain Red/.test(drawn) && /domain Black/.test(drawn) && /management/.test(drawn), drawn.slice(0, 200));
        const probs = drawnProblems();
        check(`${theme}: cross-domain example, measured in the browser: nothing overlaps`, !probs.length, probs.slice(0, 3).join('; '));
      }
      if (before === null) html.removeAttribute('data-theme');
      else html.setAttribute('data-theme', before);
      await tick(20);
      // the trace with a service: leg 1 ends at the gateway, leg 2 is the gateway's own
      app.select(null);
      app.setTraceForm({ from: 'red-ws', to: '10.10.0.1', service: 'tcp/443', back: false });
      app.openTrace();
      await tick(20);
      if (q('#trace-go')) (q('#trace-go') as HTMLElement).click();
      await tick(20);
      const leg = q('section.trace-leg');
      check(
        'Trace path with a service through a protocol break: leg 1 reaches the gateway, leg 2 is listed as the gateway\'s own transfer and both are marked',
        !!q('#trace-service') && !!leg && /Leg 2 \(started by the gateway\)/.test(leg.textContent || '') && /protocol break at cdg|Protocol break at cdg/.test(leg.textContent || '') && !!q('#viewport .trace-main[data-ref="device:black-web"]'),
        leg ? leg.textContent || '' : 'no leg',
      );
      app.exitTrace();
      await app.exitWorkspace();
      await tick(10);
      // changing a type asks first, lists what goes, cancels or does it in one undo step
      app.loadExampleNamed('device-types.yaml');
      await tick(20);
      app.select('device:fw');
      click('[data-tab="edit"]');
      await tick(20);
      const yaml0 = app.exportText();
      const typeSel = q('#side-body select[data-key="type"]') as HTMLSelectElement;
      typeSel.value = 'switch';
      typeSel.dispatchEvent(new Event('change', { bubbles: true }));
      await tick(30);
      const dlgText = q('#modal[open]') ? q('#modal')!.textContent || '' : '';
      check('changing a device\'s type asks first and lists what no longer fits (its kind)', /Change the type of fw\?/.test(dlgText) && /kind: ngfw/.test(dlgText), dlgText.slice(0, 200));
      const cancel = Array.prototype.find.call(doc.querySelectorAll('#modal[open] .modal-btns button'), (b: Element) => /Cancel/.test(b.textContent || '')) as HTMLElement | undefined;
      if (cancel) cancel.click();
      await tick(30);
      check('Cancel keeps the device as it was', app.exportText() === yaml0);
      const typeSel2 = q('#side-body select[data-key="type"]') as HTMLSelectElement;
      typeSel2.value = 'switch';
      typeSel2.dispatchEvent(new Event('change', { bubbles: true }));
      await tick(30);
      const go = Array.prototype.find.call(doc.querySelectorAll('#modal[open] .modal-btns button'), (b: Element) => /Change the type/.test(b.textContent || '')) as HTMLElement | undefined;
      if (go) go.click();
      await tick(30);
      const changed = /- id: fw\n {4}label: fw1\n {4}type: switch\n/.test(app.exportText());
      click('#btn-undo');
      await tick(30);
      check('confirming changes the type and removes the kind in one step; one undo brings both back', changed && app.exportText() === yaml0);
      // a System's purpose is required and offered without a default; Find finds by role
      app.select('device:nms');
      await tick(20);
      const purpose = q('#side-body select[data-key="purpose"]') as HTMLSelectElement | null;
      check('a System shows its purpose (required, no default offered) and its icon among its purpose\'s', !!purpose && purpose.value === 'host' && Array.prototype.some.call(purpose.options, (o: HTMLOptionElement) => o.value === '' && /Select what it does/.test(o.textContent || '')));
      app.mdoc!.markSaved();
    }

    // ------------------------------------------------ services and Wi-Fi: the Services card, Add service…, Wireless access, badges, both themes
    {
      const html = doc.documentElement;
      const before = html.getAttribute('data-theme');
      const rgb = (x: string): number[] => {
        const m = /rgba?\(([^)]+)\)/.exec(x);
        return m ? m[1].split(',').map((y) => parseFloat(y)) : [0, 0, 0, 0];
      };
      const hex = (v: number[]): string => '#' + v.slice(0, 3).map((x) => Math.round(x).toString(16).padStart(2, '0')).join('');
      const seenBg = (el: HTMLElement): string => {
        const layers: number[][] = [];
        for (let e: HTMLElement | null = el; e; e = e.parentElement) {
          const b = rgb(doc.defaultView!.getComputedStyle(e).backgroundColor);
          const a = b.length > 3 ? b[3] : 1;
          if (a > 0) layers.push([b[0], b[1], b[2], a]);
          if (a >= 1) break;
        }
        let seen = [255, 255, 255];
        for (const l of layers.reverse()) seen = seen.map((v, i) => l[i] * l[3] + v * (1 - l[3]));
        return hex(seen);
      };
      for (const theme of ['light', 'dark']) {
        html.setAttribute('data-theme', theme);
        app.loadExampleNamed('enterprise-campus.yaml');
        app.setView('physical');
        await tick(20);
        app.select('device:srv');
        click('[data-tab="edit"]');
        await tick(20);
        const side = q('#side-body') as HTMLElement;
        const add = side.querySelector('select[data-t="add-service"]') as HTMLSelectElement | null;
        const offered = add ? Array.prototype.filter.call(add.options, (o: HTMLOptionElement) => o.value && !o.disabled).map((o: HTMLOptionElement) => o.value) : [];
        const off = add ? Array.prototype.filter.call(add.options, (o: HTMLOptionElement) => o.disabled).map((o: HTMLOptionElement) => o.textContent || '') : [];
        check(
          `${theme}: a server's Services card: a card per service it runs (NTP, AAA, Syslog collector, Monitoring), Add service… offers the rest it may run and lists the others disabled with the reason`,
          ['ntp', 'aaa', 'syslog', 'monitoring'].every((id) => !!side.querySelector(`[data-svc-card="${id}"]`)) && offered.indexOf('proxy') >= 0 && offered.indexOf('ntp') < 0 &&
            off.some((t) => /^Wireless access — /.test(t)) && off.some((t) => /^NAT — /.test(t)),
          `offered ${offered.join(',')}; off ${off.join(' | ').slice(0, 200)}`,
        );
        const secret = side.querySelector('[data-svc-card="aaa"] input[data-p*="secret"]') as HTMLInputElement | null;
        check(`${theme}: the AAA card's shared secret shows its placeholder`, !!secret && secret.value === '<radius-secret>', secret ? secret.value : 'no field');
        const svcEls = Array.prototype.slice.call(side.querySelectorAll('[data-group="netservices"] .svc-name, [data-group="netservices"] label, [data-group="netservices"] .help')) as HTMLElement[];
        const low = svcEls.map((el) => [el, contrast(hex(rgb(doc.defaultView!.getComputedStyle(el).color)), seenBg(el))] as [HTMLElement, number]).filter((x) => x[1] < 4.5);
        check(`${theme}: the Services card's names, labels and help are readable (AA)`, svcEls.length > 0 && !low.length, low.slice(0, 3).map((x) => `${(x[0].textContent || '').slice(0, 30)}: ${x[1].toFixed(2)}`).join('; '));
        const node = q('#viewport g.device[data-ref="device:srv"]');
        const tip = node ? node.querySelector('title') : null;
        const nodeText = node ? Array.prototype.map.call(node.querySelectorAll('text'), (e: Element) => e.textContent || '').join('|') : '';
        check(`${theme}: srv's badge line says three services and how many more; its tooltip names them all`, /DHCP · DNS · NTP \+3/.test(nodeText) && !!tip && /Monitoring/.test(tip.textContent || ''), nodeText + ' / ' + (tip ? tip.textContent : 'no tooltip'));
        app.select('device:ap1');
        await tick(20);
        const wcard = side.querySelector('[data-svc-card="wireless"]') as HTMLElement | null;
        const nets = wcard ? wcard.querySelectorAll('.wifi-card').length : 0;
        check(
          `${theme}: an access point's Wireless access (built in, no Remove): a card per Wi-Fi network with its VLAN and its clients; the controller`,
          !!wcard && nets === 2 && /Wireless access \(built in\)/.test(side.textContent || '') && !side.querySelector('[data-act="remove-service"][data-svc="wireless"]') && /w-laptop1/.test(wcard.textContent || '') && !!wcard.querySelector('[data-p*="controller"]'),
          wcard ? (wcard.textContent || '').slice(0, 200) : 'no card',
        );
        const drawn = Array.prototype.map.call(doc.querySelectorAll('#viewport text'), (e: Element) => e.textContent || '').join('|');
        check(`${theme}: the radio's end of a wireless connection says its SSID and VLAN`, /SSID “Campus-Guest”/.test(drawn), drawn.slice(0, 200));
        const probs = drawnProblems();
        check(`${theme}: enterprise-campus example, measured in the browser: nothing overlaps`, !probs.length, probs.slice(0, 3).join('; '));
      }
      if (before === null) html.removeAttribute('data-theme');
      else html.setAttribute('data-theme', before);
      await tick(20);
      // Add service… on a router: the empty block with its errors; one undo removes it
      app.loadExampleNamed('multi-ssid-ap.yaml');
      await tick(20);
      app.select('device:guest-gw');
      click('[data-tab="edit"]');
      await tick(20);
      const y0 = app.exportText();
      const add = q('#side-body select[data-t="add-service"]') as HTMLSelectElement | null;
      if (add) {
        add.value = 'ntp';
        add.dispatchEvent(new Event('change', { bubbles: true }));
      }
      await tick(30);
      const added = /guest-gw[\s\S]*?ntp:/.test(app.exportText()) && !!q('#side-body [data-svc-card="ntp"]') && /needs its stratum/.test(q('#side-body')!.textContent || '');
      click('#btn-undo');
      await tick(30);
      check('Add service… writes the service with nothing chosen (its required fields are errors) and one undo takes it back', added && app.exportText() === y0);
      // Find by SSID
      const hits = search(app.session!.model, 'Guest', 200);
      check('Find lists a Wi-Fi network by its SSID (its access point)', hits.some((h) => h.ref === 'device:ap1' && /Wi-Fi network/.test(h.kind)), hits.map((h) => h.kind + ':' + h.ref).join(', '));
      app.mdoc!.markSaved();
    }

    // ------------------------------------------------ the Objects list: folding moves no section heading, both themes
    {
      const html = doc.documentElement;
      const before = html.getAttribute('data-theme');
      for (const theme of ['light', 'dark']) {
        html.setAttribute('data-theme', theme);
        const why = await outlineStability(app, doc);
        check(`${theme}: Objects list: folding and unfolding a section (empty, populated, with a problem badge; by a click and by the keyboard; all at once) moves no heading; focus stays on it and takes no room`, !why.length, why.slice(0, 4).join('; ') + ` [workspace ${app.workspace()}, active ${doc.activeElement ? doc.activeElement.tagName + '#' + doc.activeElement.id : ''}]`);
        app.mdoc!.markSaved();
      }
      if (before === null) html.removeAttribute('data-theme');
      else html.setAttribute('data-theme', before);
    }

    // ------------------------------------------------ Analyze as architecture validation: verdicts, layers, evidence, snapshots, design checks, what if, contextual focus
    {
      app.loadExampleNamed('ot-network.yaml');
      click('[data-view-btn="physical"]');
      await tick();
      const yamlBefore = app.exportText();
      // an application to its peer: the service from the listener, layer by layer, verdict first
      app.setTraceForm({ from: 'hmi/poll', to: '', service: '', vrf: 'auto', back: false });
      app.runTrace();
      await tick();
      const verdict = q('#trace-verdict') as HTMLElement | null;
      const layers = Array.from(doc.querySelectorAll(':is(#toolwin, [data-an-root]) .comm-layers > li[data-layer]')).map((l) => `${l.getAttribute('data-layer')}:${(l.className.match(/v-(\w+)/) || [])[1]}`);
      check(
        'Communication: an application end takes its peer’s transport and port; the answer once, what is established (the static verdict, a mark and words, then the layers: addresses, path, policy, listener), and runtime behaviour said as a limitation of static analysis, not as a failed layer',
        !!verdict && verdict.getAttribute('data-verdict') === 'satisfied' && verdict.getAttribute('role') === 'status' && /Reachable within scope/.test(verdict.textContent || '') && layers.join(' ') === 'address:satisfied path:satisfied policy:satisfied listener:satisfied' && /^Runtime limitation: /.test(q('#an-runtime-limit')!.textContent || '') && /TCP 502 \(the listener plc\/registers\)/.test(q('#an-paths .trace-ends')!.textContent || '') && doc.querySelectorAll('#ws-an-dock #diag-state').length === 1,
        layers.join(' '),
      );
      check('the default evidence is the main path, never the runtime limitation (static analysis establishes nothing more there)', app.analyzeSelection() === 'path:trace-main' && q('#ws-an-right #an-detail')!.getAttribute('data-ev-kind') === 'Path', app.analyzeSelection());
      // "Why this hop?": the hop's decision evidence in the evidence panel (the same place as every other evidence)
      const why = q(':is(#toolwin, [data-an-root]) [data-trace-path="trace-main"] .why-btn[data-an-item]') as HTMLButtonElement | null;
      const key = why ? why.getAttribute('data-an-item') || '' : '';
      if (why) why.click();
      await tick();
      const ev = q('#ws-an-right #an-detail') as HTMLElement | null;
      check('“Why?” shows the hop’s decision evidence in the evidence panel (aria-pressed): the lookup, the selected route and why it won, the layer-2 way; the hop’s row marked', !!why && /^hop:trace-main:\d/.test(key) && app.analyzeSelection() === key && (q(`[data-an-item="${key}"].why-btn`) as HTMLElement).getAttribute('aria-pressed') === 'true' && !!ev && ev.getAttribute('data-ev-kind') === 'Hop' && /Lookup/.test(ev.textContent || '') && /Layer 2/.test(ev.textContent || '') && !!q(`tr.hop-row.an-selected[data-an-item="${key}"]`), key);
      // a closed port: reachable, but nothing listens; the layer says it
      app.setTraceForm({ from: 'hmi', to: 'plc', service: 'tcp/9999' });
      app.runTrace();
      await tick();
      check('a reachable address without a listener is not a success: the listener layer is violated, the path satisfied', (q('#trace-verdict') as HTMLElement).getAttribute('data-verdict') === 'violated' && /Reachable, but nothing listens on TCP 9999 at plc/.test(q('#trace-verdict')!.textContent || '') && !!q(':is(#toolwin, [data-an-root]) .comm-layers > li[data-layer="path"].v-satisfied') && !!q(':is(#toolwin, [data-an-root]) .comm-layers > li[data-layer="listener"].v-violated'));
      check('the context line says the configured model; no simulation was started by a check', /^Result shown: Configured model · Selected endpoints · computed \d\d:\d\d:\d\d$/.test(q(':is(#toolwin, [data-an-root]) .an-ctx-line')!.textContent || '') && !app.simulationOn() && app.exportText() === yamlBefore);
      // both themes: the verdicts' marks in the theme's colours, never colour alone (a mark and words)
      for (const theme of ['light', 'dark']) {
        app.theme.set(theme as 'light' | 'dark');
        await tick();
        const bg = doc.defaultView!.getComputedStyle(q('#toolwin') as Element).backgroundColor;
        const mark = q(':is(#toolwin, [data-an-root]) .comm-layers > li[data-layer="listener"] .v-mark') as HTMLElement | null;
        const ok = q(':is(#toolwin, [data-an-root]) .comm-layers > li[data-layer="path"] .v-mark') as HTMLElement | null;
        const col = mark ? doc.defaultView!.getComputedStyle(mark).color : bg;
        check(`${theme} theme: a verdict is a mark and words in the theme’s colours (✕ violated and ✓ satisfied differ from the background and from each other)`, !!mark && !!ok && /✕/.test(mark.textContent || '') && /✓/.test(ok.textContent || '') && col !== bg && col !== doc.defaultView!.getComputedStyle(ok).color && /Destination listener/.test(mark.parentElement!.textContent || ''));
      }
      app.theme.set('dark');
      await tick();
      app.exitTrace();
      app.closeToolWindow();
      await tick();
      // contextual focus: the dependencies of the PLC's applications (configured, not proof of reachability)
      app.select('device:plc');
      app.openFocusWindow();
      await tick();
      const ctxBtn = q(':is(#toolwin, [data-an-root]) [data-focus-ctx*="\\"app\\""]') as HTMLElement | null;
      check('Focus: contextual actions that apply to the selection only (the PLC: its application and service dependencies)', !!ctxBtn && /Application and service dependencies/.test(ctxBtn.textContent || ''));
      if (ctxBtn) ctxBtn.click();
      await tick();
      const shown = app.session!.shownDevices();
      check('the dependencies are shown (the broker and the HMI), the banner says it is configured structure; Exit focus ends it', shown.has('edge') && shown.has('hmi') && shown.has('plc') && /not proof that they reach each other/.test(q('#mode-text')!.textContent || '') && (q('#focus-more') as HTMLButtonElement).disabled);
      app.exitFocus();
      app.closeToolWindow();
      await tick();
      check('… and the complete diagram is back', !app.session!.state.focus && app.session!.shownDevices().size === app.session!.model.devices.length);
      // Design checks: add an expectation with the form (one undo step), evaluate it statically
      app.openDesignChecks();
      await tick();
      check('Analyze → Design review: requirements: the example’s saved requirements, not evaluated until Evaluate (nothing runs on its own); Findings is the other mode; Evaluate has the focus', app.analyzeTask() === 'review' && app.analyzeMode() === 'requirements' && /^3 saved requirements, not evaluated yet.$/.test(q('#dc-status')!.textContent || '') && doc.activeElement === q('#dc-evaluate') && !!q('[data-an-mode="findings"]') && !app.simulationOn());
      (q('#dc-add') as HTMLElement).click();
      await tick();
      const setF = (id: string, v: string): void => {
        const i = q('#' + id) as HTMLInputElement;
        i.value = v;
        i.dispatchEvent(new Event('input', { bubbles: true }));
      };
      check('Add requirement: an editor in the right panel that says it is one (its title, Save and Cancel), the basic fields (name, outcome, source, destination, failure condition) with the rest collapsed under Advanced; the name has the focus', doc.activeElement === q('#dc-f-name') && /^New requirement$/.test(q('#an-ed-h')!.textContent || '') && !!q('#ws-an-right #an-editor #an-ed-save') && !!q('#an-ed-cancel') && !!q('#dc-f-expect') && !!q('#dc-f-from') && !!q('#dc-f-to') && !!q('#dc-f-failure') && !(q(':is(#toolwin, [data-an-root]) .dc-adv') as HTMLDetailsElement).open);
      setF('dc-f-name', 'Polling the PLC');
      setF('dc-f-from', 'hmi/poll');
      (q('#an-ed-save') as HTMLElement).click();
      await tick();
      const rowE0 = q(':is(#toolwin, [data-an-root]) tr[data-exp="polling-the-plc"]') as HTMLElement | null;
      check('saved with the model (one undo step), not evaluated on its own: its row says Not evaluated, the editor is closed', (/expectations:\n {2}- \{?id: polling-the-plc/.test(app.exportText()) || /id: polling-the-plc/.test(app.exportText())) && !!rowE0 && /Not evaluated/.test(rowE0.textContent || '') && !q('#an-editor'), app.exportText().slice(app.exportText().indexOf('expectations:'), app.exportText().indexOf('expectations:') + 160));
      (q('#dc-evaluate') as HTMLElement).click();
      await tick();
      const rowE = q(':is(#toolwin, [data-an-root]) tr[data-exp="polling-the-plc"]') as HTMLElement | null;
      check('… Evaluate: its row has the verdict chip (a mark and words), the requirement, the reason', !!rowE && /Satisfied/.test(rowE.textContent || '') && /hmi\/poll → its configured peer/.test(rowE.textContent || '') && /Reachable within scope/.test(rowE.textContent || ''));
      app.undo();
      await tick();
      check('undo removes it again', app.exportText() === yamlBefore);
      // a blocked expectation: its enforcement under Advanced, the boundary only when a boundary is chosen
      (q('#dc-add') as HTMLElement).click();
      await tick();
      const expSel = q('#dc-f-expect') as HTMLSelectElement;
      expSel.value = 'blocked';
      expSel.dispatchEvent(new Event('change', { bubbles: true }));
      await tick();
      check('an isolation requirement: how it is enforced is in the primary fields, not under Advanced — no communication possible (the default), a modeled policy must deny it, a specified boundary must deny it; no boundary field until one is asked for', !!q('#dc-f-enforce') && !q('#dc-f-enforce')!.closest('.dc-adv') && (q('#dc-f-enforce-unreachable') as HTMLInputElement).checked && !!q('#dc-f-enforce-policy') && !!q('#dc-f-enforce-boundary') && !q('#dc-f-boundary') && doc.activeElement === q('#dc-f-expect'));
      const enfB = q('#dc-f-enforce-boundary') as HTMLInputElement;
      enfB.click();
      await tick();
      check('… A specified boundary must deny it shows the boundary field, with its help', !!q('#dc-f-boundary') && /selected enforcement boundary must deny/.test(q('#dc-f-enforce-help')!.textContent || '') && (q('#dc-f-enforce-boundary') as HTMLInputElement).checked);
      setF('dc-f-name', 'IT kept out at the gateway');
      setF('dc-f-from', 'eng-ws');
      setF('dc-f-to', 'plc/registers');
      (q('#an-ed-save') as HTMLElement).click();
      await tick();
      check('… without the boundary the editor says what is missing, and the boundary field has the focus', /Give the boundary/.test(q('#an-ed-error')!.textContent || '') && doc.activeElement === q('#dc-f-boundary'));
      setF('dc-f-boundary', 'pgw');
      (q('#an-ed-save') as HTMLElement).click();
      await tick();
      (q('#dc-evaluate') as HTMLElement).click();
      await tick();
      const rowB = q(':is(#toolwin, [data-an-root]) tr[data-exp="it-kept-out-at-the-gateway"]') as HTMLElement | null;
      check('… saved with enforce and boundary, evaluated: violated, with the reason (the path reaches the PLC)', /enforce: boundary/.test(app.exportText()) && /boundary: pgw/.test(app.exportText()) && !!rowB && /\(denied at pgw\)/.test(rowB.textContent || '') && rowB.classList.contains('v-violated') && /Reachable: 1 of 1 evaluated path reaches plc/.test(rowB.textContent || ''), rowB ? rowB.textContent || '' : 'no row');
      app.undo();
      await tick();
      check('… undo removes it', app.exportText() === yamlBefore);
      app.closeToolWindow();
      await tick();
      // Single points of failure: a failure domain added in the window, then what if it fails
      app.openSpof();
      for (let k = 0; k < 400 && !app.spofServiceDone(); k++) await tick();
      check('the service and requirement impact of every candidate is checked; the coverage line says so', /Service and requirement impact: Checked all \d+ candidates, against \d+ configured dependenc/.test(q('#spof-progress')!.textContent || ''), q('#spof-progress')!.textContent || '');
      // failure domains: an explicit editor (Outage impact → Edit failure domains…), not part of every question
      app.openResilience('outage');
      await tick();
      (q('#dom-config') as HTMLElement).click();
      await tick();
      check('Edit failure domains… opens an editor in the right panel that says it is one; nothing is evaluated by it', /^Failure domains$/.test(q('#an-ed-h')!.textContent || '') && !!q('#ws-an-right #an-editor #dom-add'));
      (q('#dom-add') as HTMLElement).click();
      await tick();
      setF('dom-f-label', 'Edge shelf');
      setF('dom-f-members', 'edge');
      (q('#an-ed-save') as HTMLElement).click();
      await tick();
      check('a failure domain is added by its explicit members (one undo step)', app.session!.model.failureDomains.length === 2 && app.session!.model.failureDomains[1].id === 'edge-shelf' && app.session!.model.failureDomains[1].members.join() === 'edge' && /id: edge-shelf/.test(app.exportText()));
      const sel = q('#oi-set') as HTMLSelectElement;
      sel.value = 'domain:cell-cabinet';
      (q('#oi-set-add') as HTMLElement).click();
      await tick();
      check('a saved failure set is an optional shortcut: its components are added and shown, each said to come from the set', ['device:tap', 'device:cell-sw', 'device:edge'].every((r) => !!q(`#ws-an-left [data-oi-pick="${r}"]`)) && /3 from the saved failure set Cell cabinet/.test(q('#oi-counts')!.textContent || '') && /does not change the saved failure set/.test(q('#oi-condition')!.textContent || ''), q('#oi-condition')!.textContent || '');
      (q('#oi-go') as HTMLElement).click();
      await tick();
      check('… capacity: the applications with an interval are the stated traffic, evaluated (what the outage leaves without a path is said: not carried)', /^Capacity under the outage: \d+ demands?: \d+ fit.*\d+ not carried$/.test(q('#oi-capacity summary')!.textContent || ''), q('#oi-capacity summary') ? q('#oi-capacity summary')!.textContent || '' : 'no capacity group');
      check('Outage impact of the set: the comparison with the same baseline says which dependencies become unavailable (the MQTT clients lose their broker), with the context (a hypothetical outage on the configured model)', /Outage: cell-sw, edge, tap/.test(q('#oi-summary')!.textContent || '') && /configured dependenc(y becomes|ies become) unavailable/.test(q('#oi-summary')!.textContent || '') && !!q('[data-an-root] .wi-group[data-change="unavailable"]') && /Outage of cell-sw, edge, tap/.test(q('#ws-an-left .an-ctx-line')!.textContent || '') && /Hypothetical outage: cell-sw, edge, tap/.test(q('#ws-an-left .an-ctx-line')!.textContent || ''), q('#oi-summary')!.textContent || '');
      app.undo();
      await tick();
      check('undo removes the domain; the outage result is marked outdated, not computed again', app.exportText() === yamlBefore && !!q('#ws-an-left .an-outdated') && /Outage: cell-sw, edge, tap/.test(q('#oi-summary')!.textContent || ''));
      app.closeToolWindow();
      await tick();
      // a snapshot: the guest's address from its lease, the policy's decision
      app.loadExampleNamed('private-house.yaml');
      await tick();
      app.setTraceForm({ from: 'guest-phone', to: 'core', service: 'tcp/22', vrf: 'auto', back: false });
      app.runTrace();
      await tick();
      check('configured model: a DHCP client has no address yet: Indeterminate, with the reason (not a guess)', (q('#trace-verdict') as HTMLElement).getAttribute('data-verdict') === 'indeterminate' && /takes its IPv4 address by DHCP at runtime/.test(q('#trace-verdict')!.textContent || ''));
      app.startProtocolSimulation({ protocols: protocolEntriesOf(app.session!.model).map((e) => e.id), params: {}, senders: [] });
      await tick();
      const ctl = app.simController()!;
      ctl.setPlaying(false);
      ctl.runTo(30000);
      ctl.refresh(true);
      await tick();
      app.openTrace();
      app.runTrace();
      await tick();
      check('a simulation snapshot (the default while one runs): the lease is the source, the firewall’s policy blocks SSH; the context says the snapshot’s time', (q('#trace-verdict') as HTMLElement).getAttribute('data-verdict') === 'violated' && /Blocked by policy/.test(q('#trace-verdict')!.textContent || '') && /DHCPv4/.test(q(':is(#toolwin, [data-an-root]) .comm-layers > li[data-layer="address"]')!.textContent || '') && /^Result shown: Frozen simulation snapshot at t = \d+ s · Selected endpoints · computed \d\d:\d\d:\d\d$/.test(q(':is(#toolwin, [data-an-root]) .an-ctx-line')!.textContent || '') && !!q(':is(#toolwin, [data-an-root]) [data-an-source="snapshot"][aria-checked="true"]'), `${(q('#trace-verdict') as HTMLElement).textContent} | ${(q(':is(#toolwin, [data-an-root]) .an-ctx-line') || { textContent: 'no context' }).textContent}`);
      check('the handoff prepares the same exchange in Network events, prefilled, nothing sent', !!q('#trace-handoff') && !(q('#trace-handoff') as HTMLButtonElement).disabled && (() => {
        const before = ctl.sim.actions().length;
        (q('#trace-handoff') as HTMLElement).click();
        // (the same destination interface, its effective address when sent; the same source interface and port)
        return ctl.sim.actions().length === before && (q('#sim-t-to') as HTMLSelectElement).value === 'core' && /\|192\.168\.10\.1$/.test((q('#sim-t-toif') as HTMLSelectElement).value) && (q('#sim-t-port') as HTMLInputElement).value === '22' && (q('#sim-t-kind') as HTMLSelectElement).value === 'tcp';
      })(), `${q('#trace-handoff') ? (q('#trace-handoff') as HTMLButtonElement).disabled + ' ' + q('#trace-handoff')!.getAttribute('title') : 'no button'} | toif ${(q('#sim-t-toif') as HTMLSelectElement | null)?.value} port ${(q('#sim-t-port') as HTMLInputElement | null)?.value} to ${(q('#sim-t-to') as HTMLSelectElement | null)?.value} kind ${(q('#sim-t-kind') as HTMLSelectElement | null)?.value}`);
      check('the path MTU: one line under the layers (collapsed), honest about MTUs the model does not write', !!q('#trace-mtu') && !(q('#trace-mtu') as HTMLDetailsElement).open && /^. ?Path MTU: /.test(q('#trace-mtu summary')!.textContent || '') && (/not known|At most|No evaluated path reaches the destination: there is no path MTU/.test(q('#trace-mtu summary')!.textContent || '') || !!q('#trace-mtu-test')), q('#trace-mtu') ? q('#trace-mtu summary')!.textContent || '' : 'no section');
      check('what the simulation gets is said under the result: carried over, and what is not', !!q('#trace-carry') && /Source: guest-phone/.test(q('#trace-carry')!.textContent || '') && /Not carried over: Expected outcome/.test(q('#trace-carry')!.textContent || ''));
      check('nothing to compare before a send of it (said, nothing sent)', !!q('#trace-compare') && !app.compareTrace() && !q('#trace-compare-res') && /send it first/.test(q('#toast')!.textContent || ''));
      check('the diagnosis comes first under the verdict: blocked by the policy layer, the question with its context, and a next action that only prepares', (() => {
        const d = q('#diag') as HTMLElement | null;
        if (!d || d.getAttribute('data-state') !== 'blocked' || !/Policy — Violated/.test((q('#diag-blockers') || { textContent: '' }).textContent || '') || !/Simulation snapshot at t =/.test((q('#diag-question') || { textContent: '' }).textContent || '')) return false;
        const before = ctl.sim.actions().length;
        const now = ctl.sim.now;
        const b = q('#diag-next [data-diag-act="handoff"]') as HTMLButtonElement | null;
        if (!b || b.disabled) return false;
        b.click();
        return ctl.sim.actions().length === before && ctl.sim.now === now && (q('#sim-t-port') as HTMLInputElement).value === '22';
      })(), (q('#diag') || { textContent: 'no diagnosis' }).textContent || '');
      // the user sends it; the comparison is then offered, and agrees (blocked statically, not delivered)
      (q('#sim-t-send') as HTMLElement).click();
      ctl.runTo(ctl.sim.now + 30000);
      ctl.refresh(true);
      app.redrawTrace();
      await tick();
      check('after the send: Compare with simulation sets the static result beside it', !!q('#trace-compare') && !(q('#trace-compare') as HTMLButtonElement).disabled && app.compareTrace() && !!q('#trace-compare-res') && q('#trace-compare-res [data-agree]')!.getAttribute('data-agree') === 'yes' && /They agree/.test(q('#trace-compare-res')!.textContent || ''), q('#trace-compare-res') ? q('#trace-compare-res')!.textContent || '' : 'no comparison');
      check('after Compare the diagnosis has the recorded send: its runtime cause is the firewall’s policy, with the packet and the rule', (() => {
        const d = q('#diag') as HTMLElement | null;
        return !!d && d.getAttribute('data-state') === 'blocked' && /send #\d+/.test((q('#diag-question') || { textContent: '' }).textContent || '') && !!q('#diag-blockers [data-source="runtime"][data-rel="cause"]') && !!q('#diag-blockers [data-diag-ref^="policy:"]');
      })(), (q('#diag') || { textContent: 'no diagnosis' }).textContent || '');
      check('navigating the evidence selects, and moves no clock, sends nothing, changes no model', (() => {
        const before = ctl.sim.actions().length;
        const tests = ctl.sim.tests().length;
        const now = ctl.sim.now;
        const y = app.exportText();
        const ref = q('#diag-blockers [data-diag-ref^="policy:"]') as HTMLElement;
        ref.click();
        const dev = (ref.getAttribute('data-diag-ref') || '').split(':')[1];
        return app.session!.state.selected === 'device:' + dev && ctl.sim.now === now && ctl.sim.actions().length === before && ctl.sim.tests().length === tests && app.exportText() === y;
      })());
      check('while the simulation runs the model is locked: Save as expectation… says so', (q('#trace-save-exp') as HTMLButtonElement).disabled && !app.traceToExpectation());
      app.exitSimulation();
      await tick();
      app.redrawTrace();
      await tick();
      check('Save as requirement… opens Design review’s editor with the fields of the check, nothing saved yet; Back returns to Communication', !(q('#trace-save-exp') as HTMLButtonElement).disabled && app.traceToExpectation() && app.analyzeTask() === 'review' && /^New requirement$/.test(q('#an-ed-h')!.textContent || '') && (q('#dc-f-from') as HTMLInputElement).value === 'guest-phone' && (q('#dc-f-to') as HTMLInputElement).value === 'core' && (q('#dc-f-service') as HTMLInputElement).value === 'tcp/22' && (q('#dc-f-expect') as HTMLSelectElement).value === 'blocked' && app.session!.model.expectations.length === 4 && /Back to Communication/.test((q('#an-back') || { textContent: '' }).textContent || ''));
      (q('#an-ed-cancel') as HTMLElement).click();
      await tick();
      check('Cancel leaves the editor: the model unchanged, the requirements again', !q('#an-editor') && app.session!.model.expectations.length === 4 && !!q('#dc-status'));
      app.exitTrace();
      app.closeToolWindow();
      await tick();
      app.mdoc!.markSaved();
    }

    // ---- the Experiments workspace: the panels, an explicit Run, the step states and verdicts, Stop, Reset, the editor
    {
      const exYaml = 'netatlas: 1\ntitle: Experiment check\ndevices:\n  - {id: a, type: endpoint, interfaces: [{id: e0, ip: 10.0.0.1/24}]}\n  - {id: b, type: endpoint, interfaces: [{id: e0, ip: 10.0.0.2/24}]}\nlinks:\n  - {id: l1, a: "a:e0", b: "b:e0"}\nexperiments:\n  - id: cut\n    name: The cable cut\n    duration: 40s\n    actions:\n      - {id: ping1, at: 5s, do: send, target: a, to: b}\n      - {at: 15s, do: fail, target: l1}\n      - {id: ping2, at: 20s, do: send, target: a, to: b}\n    observe:\n      - {at: 12s, of: send, target: ping1, expect: delivered}\n      - {of: send, target: ping2, expect: failed}\n      - {of: link, target: l1, expect: down}\n';
      const loaded = app.loadText(exYaml, 'experiment-check.yaml', 'file');
      await tick();
      const before = app.exportText();
      const undoBefore = app.mdoc!.canUndo();
      await app.enterExperiments();
      await tick();
      check('entering Experiments changes nothing in the model and adds no undo step', app.exportText() === before && app.mdoc!.canUndo() === undoBefore);
      check(
        'Simulate → Experiments… enters the Experiments workspace: its panels named (Experiments, Step, Experiment run), the banner with Exit Experiments, Simulate marked; the experiment selected; nothing has run (opening never starts one)',
        loaded.ok && app.workspace() === 'experiments' && q('#sim-setup-title')!.textContent === 'Experiments' && q('#sim-actions-title')!.textContent === 'Step' && q('#sim-dock-title')!.textContent === 'Experiment run' && /Exit Experiments/.test(q('#ws-exit-banner')!.textContent || '') && q('#simulate-btn')!.getAttribute('aria-current') === 'true' && q('[data-an-root], .ex-item[data-exp="cut"]')!.getAttribute('aria-pressed') === 'true' && app.experimentRuns('cut').length === 0 && !app.simulationOn() && /Nothing has run: press Run/.test(q('#ex-progress')!.textContent || '') && !(q('#ex-run') as HTMLButtonElement).disabled,
      );
      check('… before a run, a short summary (start, duration, actions, observations, scope) and what it will do, in order, each step with its time', /StartFreshly booted.*Duration40 s.*Actions3.*Observations3.*ScopeEntire model \(2 devices\)/.test(q('#ex-summary')!.textContent || '') && /At 5 s: Send from a → b/.test(q('.ex-plan')!.textContent || '') && /At 12 s: delivery of “ping1” — expect delivered/.test(q('.ex-plan')!.textContent || ''));
      // Run, through its button: it plays in the diagram (the simulation's pacing and dots), only its own traffic shown
      (q('#ex-run') as HTMLElement).click();
      await tick();
      const pb = app.experimentPlayback();
      check('Run plays the experiment in the diagram: the shared simulation controller with the experiment’s simulation, only its traffic shown, no in-diagram events; editing paused; Pause, the speed and Skip to result offered', !!pb && !!pb.experiment && app.simulationOn() && pb.sim === app.experimentRunner()!.simulation && !!app.editLock() && !!q('#ex-pause') && !!q('#ex-speed') && !!q('#ex-skip') && !pb.diagramClick('device:a', 10, 10) && app.workspace() === 'experiments');
      if (pb) {
        // the clock runs as the pacing says: advance it (as frames would), and see the experiment's send on screen
        for (let k = 0; k < 60 && !pb.pacer.items.some((it) => it.f.test !== undefined); k++) pb.advance(100);
        const shown = pb.drawItems();
        check('… its send’s messages are drawn as dots (the experiment’s own operation); nothing unrelated is', shown.length > 0 && shown.every((d) => app.experimentRunner()!.relevance.classify(d.f) !== null), `${shown.length} drawn`);
      }
      (q('#ex-pause') as HTMLElement).click();
      await tick();
      check('… Pause holds its clock (Play resumes it)', !!pb && !pb.playing && (q('#ex-pause') as HTMLElement).textContent === 'Play' && /^Paused on scenario time/.test(q('#ex-progress')!.textContent || ''));
      // Skip to result: the rest at once, the same events
      (q('#ex-skip') as HTMLElement).click();
      await tick();
      const obs = (): string => Array.from(doc.querySelectorAll('#ws-exp-dock .ex-obs li')).map((x) => x.getAttribute('data-outcome')).join(',');
      const steps = Array.from(doc.querySelectorAll('#ws-exp-dock .ex-steplog li')).map((x) => x.getAttribute('data-state')).join(',');
      check('Run: from a clean start on scenario time; each action submitted (or refused, with why), each observation’s verdict with what was found; the diagram marks the targets with their verdicts', app.experimentRuns('cut').length === 1 && app.experimentRuns('cut')[0].timing === 'scenario' && obs() === 'satisfied,satisfied,satisfied' && steps === 'submitted,submitted,submitted' && /Done: 3 observations: 3 satisfied/.test(q('#ex-progress')!.textContent || '') && !!q('#viewport [data-ref="link:l1"].ws-ok') && !app.simulationOn() && !app.editLock() && !app.experimentPlayback(), `${obs()} / ${steps}`);
      app.runExperimentNow('cut');
      await tick();
      (q('#ex-compare') as HTMLElement).click();
      await tick();
      check('… run again from the same start: the same verdicts; Compare with the previous run says so', /Every observation came out as before/.test(q('#ex-compare-cut')!.textContent || '') && /The event sequences are the same/.test(q('#ex-compare-cut')!.textContent || ''), q('#ex-compare-cut') ? q('#ex-compare-cut')!.textContent || '' : 'no comparison');
      // Stop: the run ends where it is, what was not reached is said; nothing of it goes on afterwards
      (q('#ex-run') as HTMLElement).click();
      (q('#ex-stop') as HTMLElement).click();
      await tick();
      const runs3 = app.experimentRuns('cut').length;
      for (let k = 0; k < 10; k++) await tick();
      const last = app.experimentRuns('cut')[runs3 - 1];
      check('Stop ends the run where it is: undecided observations say so; no callback of it runs afterwards (nothing more is added)', !app.experimentRunning() && !!last && last.state === 'stopped' && last.observations.some((o) => /not decided: the run was stopped/.test(o.actual)) && app.experimentRuns('cut').length === runs3 && /^Stopped/.test(q('#ex-progress')!.textContent || ''));
      (q('#ex-reset') as HTMLElement).click();
      await tick();
      check('Reset results: the runs of this session are gone; what it will do is shown again', app.experimentRuns('cut').length === 0 && !!q('.ex-plan') && app.exportText() === before);
      // ---- the editor: a new experiment, a step's kind chosen and kept while it is incomplete
      (q('#ex-new') as HTMLElement).click();
      await tick();
      const sel = (id: string, v: string): void => {
        const s = q('#' + id) as HTMLSelectElement;
        s.focus();
        s.value = v;
        s.dispatchEvent(new Event('change', { bubbles: true }));
      };
      const ex = (): Experiment => app.session!.model.experiments[1];
      check('New experiment: added (one undo step) and selected, its name field focused; nothing runs', app.session!.model.experiments.length === 2 && app.experimentSelection().exp === ex().id && doc.activeElement === q('#ex-name') && !app.experimentRunning());
      sel('ex-add-action', 'power_off');
      await tick();
      check('+ Add action: the step is added and selected at once, though its target is not configured yet; the entry says so (⚠) and Run says why it can’t run', ex().actions.length === 1 && app.experimentSelection().list === 'actions' && app.experimentSelection().index === 0 && (q('#ex-kind') as HTMLSelectElement).value === 'power_off' && /⚠/.test(q('[data-ex-step="actions:0"]')!.textContent || '') && (q('#ex-run') as HTMLButtonElement).disabled && /can’t run yet/.test((q('#ex-run') as HTMLElement).title));
      sel('ex-kind', 'shut');
      await tick();
      check('choosing another action is accepted and kept after the panels are drawn again; the keyboard stays on the choice', (q('#ex-kind') as HTMLSelectElement).value === 'shut' && ex().actions[0].do === 'shut' && doc.activeElement === q('#ex-kind') && !!q('#ex-target-dev'));
      sel('ex-target-dev', 'a');
      await tick();
      check('a device chosen for an interface target is kept as a draft (not written yet); its interfaces are offered', (q('#ex-target-dev') as HTMLSelectElement).value === 'a' && !(q('#ex-target-own') as HTMLSelectElement).disabled && ex().actions[0].target === '' && doc.activeElement === q('#ex-target-own'));
      sel('ex-target-own', 'e0');
      await tick();
      check('… the interface completes it: written (a:e0), the step configured (✓)', ex().actions[0].target === 'a:e0' && !ex().actions[0].missing.length && /✓/.test(q('[data-ex-step="actions:0"]')!.textContent || ''));
      sel('ex-kind', 'join');
      await tick();
      check('a kind that takes the same target keeps it; its own required field appears, said missing while the step stays editable', ex().actions[0].target === 'a:e0' && !!q('#ex-f-group') && (q('#ex-f-group') as HTMLElement).getAttribute('aria-invalid') === 'true' && ex().actions[0].missing.indexOf('group') >= 0 && !q('#ex-note'));
      sel('ex-kind', 'power_off');
      await tick();
      check('a kind that can’t take the target clears it deliberately, and says what it cleared', ex().actions[0].target === '' && /Cleared: target/.test(q('#ex-note')!.textContent || ''));
      sel('ex-target', 'b');
      await tick();
      sel('ex-add-observation', 'device');
      await tick();
      check('+ Add observation: selected at once with its expected outcome preset (operational); its target still to choose', ex().observations.length === 1 && app.experimentSelection().list === 'observe' && (q('#ex-expect') as HTMLSelectElement).value === 'operational' && ex().observations[0].missing.indexOf('target') >= 0);
      sel('ex-target', 'b');
      await tick();
      sel('ex-expect', 'off');
      await tick();
      check('… configured: the experiment can run now (and still nothing ran)', !ex().problems.length && !(q('#ex-run') as HTMLButtonElement).disabled && app.experimentRuns(ex().id).length === 0);
      const y1 = app.exportText();
      app.undo();
      await tick();
      check('undo takes the last choice back (one step); the selection stays on the step', ex().observations[0].expect === 'operational' && app.experimentSelection().list === 'observe' && (q('#ex-expect') as HTMLSelectElement).value === 'operational');
      app.redo();
      await tick();
      check('… redo brings it back', app.exportText() === y1 && (q('#ex-expect') as HTMLSelectElement).value === 'off');
      // saved and loaded again: the steps as configured
      const name = ex().name;
      app.loadText(y1, 'experiment-check.yaml', 'file');
      await tick();
      const back = app.session!.model.experiments[1];
      check('saved and loaded again: the steps as configured (the workspace stays, bound to the loaded model)', app.workspace() === 'experiments' && !!back && back.name === name && back.actions[0].do === 'power_off' && back.actions[0].target === 'b' && back.observations[0].expect === 'off' && app.experimentRuns('cut').length === 0);
      // the saved expectations as an observation: what the model has, never invented
      app.selectExperimentStep({ exp: back.id, list: null, index: -1 });
      sel('ex-add-observation', 'expectations');
      await tick();
      check('an observation of the saved expectations offers what the model has: with none, it says so and the experiment can’t run (no requirement is invented)', /no saved expectations/.test(q('#ws-exp-right')!.textContent || '') && (q('#ex-run') as HTMLButtonElement).disabled);
      // Exit: the editing panels again
      const undoNow = app.mdoc!.canUndo();
      const yNow = app.exportText();
      (q('#ws-exit-banner') as HTMLElement).click();
      await tick();
      check('Exit Experiments: the Objects list and the Inspector again; nothing of entering or exiting is an undo step', app.workspace() === 'edit' && !!q('#outline-body') && (q('#sim-dock') as HTMLElement).hidden && app.mdoc!.canUndo() === undoNow && app.exportText() === yNow);
      app.mdoc!.markSaved();
    }

    // ---- experiments: the duration control, the starting state, For, and a cold start played in the diagram
    {
      app.loadExampleNamed('private-house.yaml');
      await tick();
      await app.enterExperiments();
      app.selectExperimentStep({ exp: 'cold-tv', list: null, index: -1 });
      await tick();
      const y0 = app.exportText();
      const u0 = app.mdoc!.canUndo();
      const num = (): HTMLInputElement => q('#ex-duration') as HTMLInputElement;
      const unit = (): HTMLSelectElement => q('#ex-duration-unit') as HTMLSelectElement;
      check('Duration: a number and its unit side by side (sec, min, hours), the unit named for assistive technology; 2 min shown as 2 min', num().type === 'number' && unit().value === 'min' && num().value === '2' && unit().getAttribute('aria-label') === 'Duration unit' && Array.from(unit().options).map((o) => o.value).join() === 'sec,min,hours' && num().parentElement === unit().parentElement);
      unit().value = 'sec';
      unit().dispatchEvent(new Event('change', { bubbles: true }));
      await tick();
      check('… another unit converts the number and keeps the duration (2 min → 120 sec); nothing in the model changes, nothing is marked modified', num().value === '120' && app.exportText() === y0 && app.mdoc!.canUndo() === u0);
      num().value = '90';
      num().dispatchEvent(new Event('change', { bubbles: true }));
      await tick();
      check('… a number in that unit is written canonically (90 sec → duration: 90s), one undo step, and still shown in the unit chosen after the panels are drawn again', /\n {4}duration: 90s\n/.test(app.exportText()) && app.session!.model.experiments.find((x) => x.id === 'cold-tv')!.duration === 90000 && num().value === '90' && unit().value === 'sec');
      num().value = '1.5';
      unit().value = 'min';
      unit().dispatchEvent(new Event('change', { bubbles: true }));
      num().value = '1.5';
      num().dispatchEvent(new Event('change', { bubbles: true }));
      await tick();
      check('… a fraction: 1.5 min is 90 s exactly (no rounding that changes it)', app.session!.model.experiments.find((x) => x.id === 'cold-tv')!.duration === 90000);
      num().value = 'abc';
      num().dispatchEvent(new Event('change', { bubbles: true }));
      num().value = '';
      num().dispatchEvent(new Event('change', { bubbles: true }));
      await tick();
      const yBad = app.exportText();
      app.selectExperimentStep({ exp: 'cold-tv', list: 'observe', index: 0 });
      app.selectExperimentStep({ exp: 'cold-tv', list: null, index: -1 });
      await tick();
      check('… an empty required value is said next to the field and not written (nothing replaces it); what was typed stays through the panels being drawn again', num().getAttribute('aria-invalid') === 'true' && /Required/.test(q('#ex-duration-msg')!.textContent || '') && app.exportText() === yBad && num().value === '');
      num().value = '2';
      num().dispatchEvent(new Event('change', { bubbles: true }));
      await tick();
      app.undo();
      await tick();
      app.redo();
      await tick();
      check('… undo and redo step through the written values', app.session!.model.experiments.find((x) => x.id === 'cold-tv')!.duration === 120000 && num().getAttribute('aria-invalid') !== 'true');
      // the starting state: three choices, one undo step each; cold leaves no settle
      const st = q('#ex-start') as HTMLSelectElement;
      check('Start: freshly booted, settled first, or Cold start — boot all devices; this one is a cold start, said in a line', Array.from(st.options).map((o) => o.value).join() === 'booted,settled,cold' && st.value === 'cold' && /Cold start — boot all devices/.test(st.textContent || '') && /boots as it normally does/.test(q('#ex-start-help')!.textContent || ''));
      st.value = 'settled';
      st.dispatchEvent(new Event('change', { bubbles: true }));
      await tick();
      const cold = (): Experiment => app.session!.model.experiments.find((x) => x.id === 'cold-tv')!;
      check('… settled first: start removed, settle written (its duration control shown)', cold().start === 'booted' && cold().settle === 30000 && !!q('#ex-settle') && !!q('#ex-settle-unit'));
      app.undo();
      await tick();
      check('… undo: the cold start again (one step)', cold().start === 'cold' && cold().settle === 0 && !q('#ex-settle'));
      // For: only on actions that last
      app.selectExperimentStep({ exp: 'tv-stream', list: 'actions', index: 0 });
      await tick();
      const hasFor = !!q('#ex-f-for') && !!q('#ex-f-for-unit') && (q('#ex-f-for') as HTMLInputElement).value === '50' && (q('#ex-f-for-unit') as HTMLSelectElement).value === 'sec';
      app.selectExperimentStep({ exp: 'tv-stream', list: 'actions', index: 1 });
      await tick();
      check('For (how long an action lasts) only where an action has a duration: a stream’s 50 sec; a join, which is instantaneous, has none', hasFor && !q('#ex-f-for'));
      // the summary before the run, the missing configuration listed before Run is enabled
      app.selectExperimentStep({ exp: 'cold-tv', list: null, index: -1 });
      await tick();
      check('before a run: start, duration, actions, observations and scope in a short summary', /StartCold start \(every device boots\)Duration2 minActions1Observations4ScopeEntire model/.test(q('#ex-summary')!.textContent || ''));
      // Run: the cold start plays in the diagram, the TV off, booting, then operational
      (q('#ex-run') as HTMLElement).click();
      await tick();
      const pb = app.experimentPlayback()!;
      const tvClass = (): string => (q('#viewport [data-ref="device:tv"]') ? q('#viewport [data-ref="device:tv"]')!.getAttribute('class') || '' : '');
      pb.advance(100);
      pb.refresh(true);
      await tick();
      const booting0 = /sim-booting/.test(tvClass());
      let operational = false;
      for (let k = 0; k < 400 && !operational; k++) {
        pb.advance(500);
        pb.refresh(true);
        if (app.experimentRunner()!.simulation.deviceState('tv').state === 'operational') {
          await tick();
          operational = !/sim-booting|sim-off/.test(tvClass());
        }
      }
      check('a cold start in the diagram: the TV is booting at the start (the shared device-state marks), then operational; the state marks follow the run', booting0 && operational, tvClass());
      const status = q('#ex-status') ? q('#ex-status')!.textContent || '' : '';
      check('… the panel says what the run waits for, in short lines (not a paragraph)', !!q('#ex-status') && status.length < 400);
      // Analyze over a playing experiment: paused, resumed when Analyze is left
      app.openAddressing();
      await tick();
      const pausedInAnalyze = !pb.playing && pb.pausedBy === 'analyze';
      await app.exitAnalyze();
      await tick();
      check('Analyze from a playing experiment pauses it (a snapshot to analyze); Exit Analyze returns to Experiments and resumes it', pausedInAnalyze && app.workspace() === 'experiments' && pb.playing && app.experimentPlayback() === pb);
      // loading another model ends the playback: nothing of the old run plays on
      const runner = app.experimentRunner()!;
      app.loadExampleNamed('ot-network.yaml');
      await tick();
      check('another model loaded during a run: the run ends (its playback gone, its result not kept), Experiments shows the new model', runner.over && !app.experimentRunning() && !app.experimentPlayback() && !app.simulationOn() && app.workspace() === 'experiments' && app.experimentRuns('cold-tv').length === 0);
      // a normal simulation after Experiments shows everything again (no experiment filter left)
      await app.exitWorkspace();
      await tick();
      app.startProtocolSimulation({ protocols: [] as string[] });
      await tick();
      const sc = app.simController()!;
      check('Start simulation after Experiments: the ordinary visibility (no experiment filter, Network events in front with the scenario muted, no end)', !!sc && sc.experiment === null && sc.pacer.mute && !sc.pacer.hiddenHoldsNothing);
      await app.exitWorkspace();
      await tick();
      app.mdoc!.markSaved();
    }

    // ---- saved views: the diagram, focus, filters, options and zoom as one named view; display state only
    {
      const vwYaml = 'netatlas: 1\ntitle: View check\ndevices:\n  - {id: a, type: endpoint, interfaces: [{id: e0, ip: 10.0.0.1/24}]}\n  - {id: sw, type: switch, interfaces: [{id: p1}, {id: p2}, {id: p3}]}\n  - {id: b, type: server, interfaces: [{id: e0, ip: 10.0.0.2/24}]}\n  - {id: c, type: endpoint, interfaces: [{id: e0, ip: 10.0.0.3/24}]}\nlinks:\n  - {id: l1, a: "a:e0", b: "sw:p1"}\n  - {id: l2, a: "b:e0", b: "sw:p2"}\n  - {id: l3, a: "c:e0", b: "sw:p3"}\n';
      app.loadText(vwYaml, 'view-check.yaml', 'file');
      await tick();
      const s = app.session!;
      app.setView('logical');
      app.setTypeVisible('server', false);
      app.select('device:sw', true);
      app.enterFocus('device:sw', 2);
      s.state.showLabels = false;
      app.render();
      await tick();
      app.openSavedViews();
      await tick();
      check('Find → Saved views…: a window with the view on screen described, a name to save it under, no saved views yet', app.toolWindow() === 'views' && /On screen: Logical view · focus sw \(2 hops\) · 1 type hidden/.test(q('#toolwin')!.textContent || '') && !!q('#vw-empty'));
      const before = app.exportText();
      (q('#vw-name') as HTMLInputElement).value = 'Switch close-up';
      (q('#vw-save') as HTMLElement).click();
      await tick();
      const y = app.exportText();
      check('… Save current view writes it to the model (one undo step): its diagram, focus, filters, options and viewport', s.model.views.length === 1 && /views:\n {2}- id: switch-close-up\n {4}name: Switch close-up\n {4}view: logical\n {4}focus: \{target: sw, hops: 2\}\n {4}hide_types: \[server\]\n {4}options: \{labels: false\}\n {4}viewport: \{x: -?\d+, y: -?\d+, zoom: [\d.]+\}/.test(y), y.slice(y.indexOf('views:')));
      app.exitFocus();
      app.setView('physical');
      app.setTypeVisible('server', true);
      s.state.showLabels = true;
      app.render();
      await tick();
      (q(':is(#toolwin, [data-an-root]) [data-vw="open"][data-id="switch-close-up"]') as HTMLElement).click();
      await tick();
      check('… Open shows it again: the logical diagram, the server type hidden, labels off, the focus on sw with 2 hops; the model unchanged, no simulation started', s.state.view === 'logical' && s.state.hiddenTypes.has('server') && !s.state.showLabels && !!s.state.focus && s.state.focus.ref === 'device:sw' && s.state.focus.hops === 2 && app.exportText() === y && !app.simulationOn());
      app.exitFocus();
      app.undo();
      await tick();
      check('… undo removes the saved view', app.exportText() === before && s.model.views.length === 0);
      app.setTypeVisible('server', true);
      s.state.showLabels = true;
      app.closeToolWindow();
      app.mdoc!.markSaved();
    }

    // ---- cable activity stands for the cable: one lane and one label side, whatever direction its traffic takes
    {
      app.loadExampleNamed('timing-ptp.yaml');
      app.setView('physical');
      await tick();
      const ref = 'link:l-rt-swb';
      const anim = new SimAnimator(doc);
      // the activity as the pacing reports it: the track of the hop counted first, which alternates with two-way PTP
      const act = (k: number): Activity[] => [{ ref, view: 'physical', track: { ref, from: k % 2 ? 'b' : 'a', to: k % 2 ? 'a' : 'b' }, counts: [['ptp', 1 + (k % 3)]] }];
      const opts = (k: number) => ({ view: 'physical' as const, reduce: false, color: () => '#29ae76', activity: act(k) });
      const sample = (): { d: string; side: number; x: number; y: number } => {
        const line = q(`.sim-activity[data-activity="${ref}"]`) as SVGPathElement | null;
        const lab = q(`.sim-activity-label[data-activity="${ref}"]`) as SVGGraphicsElement | null;
        const cable = q(`g.cable[data-ref="${ref}"] path.cable-line`) as SVGPathElement | null;
        if (!line || !lab || !cable) return { d: '', side: 0, x: NaN, y: NaN };
        const a = cable.getPointAtLength(0);
        const b = cable.getPointAtLength(cable.getTotalLength());
        const bb = lab.getBBox();
        const cx = bb.x + bb.width / 2;
        const cy = bb.y + bb.height / 2;
        const m = line.getPointAtLength(line.getTotalLength() / 2);
        return { d: line.getAttribute('d') || '', side: Math.sign((b.x - a.x) * (cy - a.y) - (b.y - a.y) * (cx - a.x)), x: m.x, y: m.y };
      };
      const run = (from: number, n: number): Array<ReturnType<typeof sample>> => {
        const out: Array<ReturnType<typeof sample>> = [];
        anim.setScene(q('#viewport .scene'));
        for (let k = from; k < from + n; k++) {
          anim.draw([], opts(k));
          out.push(sample());
        }
        return out;
      };
      const stable = (xs: Array<ReturnType<typeof sample>>): boolean => xs.every((x) => x.d && x.d === xs[0].d && x.side === xs[0].side && x.side !== 0);
      const first = run(0, 12);
      const cable = q(`g.cable[data-ref="${ref}"] path.cable-line`) as unknown as SVGPathElement;
      const mid = cable.getPointAtLength(cable.getTotalLength() / 2);
      check('cable activity (timing-ptp, rt–sw-b): the same lane and label side for 12 updates while the traffic’s direction alternates; along its cable, within the lane’s offset', stable(first) && Math.hypot(first[0].x - mid.x, first[0].y - mid.y) <= 6, first.map((x) => `${x.side}:${x.d.slice(0, 18)}`).join(' | '));
      app.zoomBy(1.6);
      app.panBy(40, -25);
      await tick();
      const zoomed = run(12, 4);
      app.render();
      await tick();
      const redrawn = run(16, 4);
      const theme = doc.documentElement.getAttribute('data-theme');
      doc.documentElement.setAttribute('data-theme', theme === 'light' ? 'dark' : 'light');
      app.render();
      await tick();
      const themed = run(20, 4);
      if (theme) doc.documentElement.setAttribute('data-theme', theme);
      check('… unchanged by pan and zoom, a redraw and a theme change (diagram coordinates, the same side)', stable(first.concat(zoomed, redrawn, themed)));
      // a deliberate geometry change: rt dragged aside — a new place, then stable again
      const pos = app.session!.positionsFor('physical').get('rt');
      if (pos) app.session!.moveNode('device:rt', { x: pos.x + 160, y: pos.y });
      app.render();
      await tick();
      const moved = run(24, 8);
      check('… after the device is dragged: placed again along the moved cable, then stable (no oscillation)', stable(moved) && moved[0].d !== first[0].d, `${moved[0].d.slice(0, 30)} vs ${first[0].d.slice(0, 30)}`);
      anim.setScene(null);
      for (const l of Array.from(doc.querySelectorAll('#viewport .layer-sim, #viewport .layer-sim-labels'))) l.remove();
      app.session!.resetPositions();
      app.fit();
      app.render();
    }

    // ---- workspace transitions: Analyze over a running simulation (paused, a snapshot), repeated transitions, evidence
    {
      app.loadExampleNamed('enterprise-wan.yaml');
      await tick();
      app.startProtocolSimulation();
      for (let k = 0; k < 20; k++) await tick();
      const ctl = app.simController()!;
      ctl.setPlaying(true);
      await tick();
      app.setTraceForm({ from: 'muc-rtr:lan0', to: 'hq-log', service: '', vrf: 'auto', back: false });
      app.runTrace();
      await tick();
      check('Analyze entered from a running simulation: the simulation pauses and stays (its panels kept, not shown); the trace reads its snapshot, and says so; the model is unchanged', app.workspace() === 'analyze' && app.simulationOn() && ctl.playState() === 'Paused' && ctl.pausedBy === 'analyze' && (q('#sim-setup-body') as HTMLElement).hidden && !!q('#sim-setup-body')!.firstChild && q('[data-an-root] .an-ctx-line')!.getAttribute('data-an-context') === 'snapshot' && /snapshot of the simulation/.test(q('#ws-text')!.textContent || ''));
      // the evidence of a layer: selected, on the right
      const pick = q('[data-an-root] [data-an-item^="layer:"]') as HTMLElement;
      const key = pick.getAttribute('data-an-item') as string;
      pick.click();
      await tick();
      check('a layer’s Evidence selected: its evidence on the right, the layer marked as selected in the results', app.analyzeSelection() === key && !!q('#ws-an-right #an-detail') && !!q('#ws-an-dock .an-selected[data-layer]'));
      (q('#ws-exit-banner') as HTMLElement).click();
      await tick();
      check('Exit Analyze: back to the simulation, which resumes (it was paused by Analyze); its panels as they were; the trace overlay gone', app.workspace() === 'simulate' && ctl.playState() === 'Playing' && !(q('#sim-setup-body') as HTMLElement).hidden && !app.currentTrace() && app.simController() === ctl);
      // repeated transitions: one handler and one loop each time (a sort toggles once, the simulation still runs once)
      for (let k = 0; k < 4; k++) {
        void app.openAddressing();
        await tick();
        await app.exitWorkspace();
        await tick();
      }
      void app.openAddressing();
      await tick();
      (q('[data-an-root] [data-addr-sort="vlan"]') as HTMLElement).click();
      await tick();
      check('after repeated transitions a control acts once (a header sorts ascending, not toggled back and forth by duplicate handlers)', q('[data-an-root] [data-addr-sort="vlan"]')!.closest('th')!.getAttribute('aria-sort') === 'ascending');
      await app.exitWorkspace();
      await tick();
      check('… and the simulation is the same one, playing once (no second controller, the frame loop resumed once)', app.simController() === ctl && ctl.playState() === 'Playing' && app.workspace() === 'simulate');
      app.exitSimulation();
      await tick();
      app.mdoc!.markSaved();
    }

    // ---- model replacement: nothing of the old model's results, selections or pending work survives
    {
      app.loadExampleNamed('ot-network.yaml');
      await tick();
      app.openDesignChecks();
      app.refreshDesignChecks();
      await tick();
      const a = q('#dc-status')!.textContent || '';
      app.openSpof();
      await tick();
      const genA = app.modelGeneration();
      const running = !app.spofServiceDone();
      app.runCommand('analyze.checks');
      await tick();
      await app.enterExperiments();
      app.runExperimentNow('cabinet-outage');
      await app.exitWorkspace();
      app.runCommand('analyze.checks');
      await tick();
      app.loadExampleNamed('timing-ptp.yaml');
      await tick();
      const b = q('#dc-status')!.textContent || '';
      const rows = Array.from(doc.querySelectorAll('[data-an-root] tr[data-exp]')).map((r) => r.getAttribute('data-exp')).join(',');
      check('another model loaded with Design review in front: its own saved requirements, not evaluated yet (never model A’s verdicts); Analyze stays, bound to it; nothing ran on its own; the session’s history was model A’s and is cleared', /^3 requirements: 2 satisfied, 1 violated/.test(a) && /^4 saved requirements, not evaluated yet\./.test(b) && rows === 'plc-time,plc-time-gm-a,rt-ntp,rt-ntp-gm-a' && app.analyzeTask() === 'review' && !app.simulationOn() && app.analysisHistory().length === 0, `${a} → ${b} [${rows}]`);
      check('… the old model’s experiment runs, selections and pending work are gone (a new model generation; the report’s job is the new model’s or none)', app.modelGeneration() > genA && app.experimentRuns('cabinet-outage').length === 0 && app.analyzeSelection() === '' && app.experimentRunning() === null);
      void running;
      // the consistency findings are the new model's own
      app.openReview('findings');
      await tick();
      const findings = q('#dc-find-h') ? (q('#dc-find-h')!.closest('section') as HTMLElement).textContent || '' : '';
      check('… and its consistency findings are its own (refreshed with the model)', !!q('#dc-find-h') && !/eng-ws|plc\/registers/.test(findings));
      app.openDesignChecks();
      await tick();
      // an ordinary edit is not a replacement: the result stays, marked outdated
      app.refreshDesignChecks();
      await tick();
      const md = app.mdoc as ModelDoc;
      md.remove(['links', md.findEntity('link', 'l-drv')!.index], 'Remove cable');
      (app as unknown as { afterEdit(n?: string): void }).afterEdit();
      await tick();
      check('an ordinary edit keeps the evaluation, marked outdated (Refresh computes it again), never cleared', /4 requirements/.test(q('#dc-status')!.textContent || '') && !!q('[data-an-root] .an-outdated'));
      app.undo();
      await app.exitWorkspace();
      md.markSaved();
    }

    // ---- the representative architectures: each public example's workflow, end to end
    {
      // private house: a saved view with the upper floors collapsed; the VLAN view
      app.loadExampleNamed('private-house.yaml');
      await tick();
      app.openSavedViews();
      await tick();
      (q(':is(#toolwin, [data-an-root]) [data-vw="open"][data-id="basement"]') as HTMLElement).click();
      await tick();
      check('private house: the saved view collapses the upper floors (their uplinks to the basement kept); the IoT VLAN view focuses on VLAN 20', !!q('.node[data-ref="device:⊞floor1"]') && !!q('.node[data-ref="device:⊞floor2"]') && !!q('.node[data-ref="device:core"]') && !q('.node[data-ref="device:ap-1"]'));
      (q(':is(#toolwin, [data-an-root]) [data-vw="open"][data-id="iot-vlan"]') as HTMLElement).click();
      await tick();
      check('… the IoT VLAN view', !!app.session!.state.focus && app.session!.state.focus.context!.kind === 'vlan' && !app.session!.state.collapsed.size && !q('.node[data-ref="device:⊞floor1"]'));
      app.exitFocus();
      app.closeToolWindow();
      // WAN: the branches' routes (default-only, a prefix filter) and the path MTU over the GRE tunnel
      app.loadExampleNamed('enterprise-wan.yaml');
      await tick();
      app.setTraceForm({ from: 'muc-rtr:lan0', to: 'hq-rtr1', service: 'icmp', vrf: 'auto', back: false });
      app.runTrace();
      await tick();
      check('WAN branch: Trace path from Munich to HQ is reachable (the prefix filter keeps HQ’s routes) and gives the path MTU of the GRE tunnel, 1400 bytes', (q('#trace-verdict')!.textContent || '').indexOf('Reachable') >= 0 && /1400/.test(q('#trace-mtu summary') ? q('#trace-mtu summary')!.textContent || '' : ''), q('#trace-mtu summary') ? q('#trace-mtu summary')!.textContent || '' : 'no MTU line');
      app.exitTrace();
      // data center: the stated replication over two spines, and what survives spine 1's power feed
      app.loadExampleNamed('datacenter-evpn.yaml');
      await tick();
      app.prepareOutage(['domain:spine1-power']);
      app.runOutage();
      await tick();
      check('data center: the outage of spine 1’s power feed — the replication that depended on the distribution over two spines exceeds the surviving 100G cables', /exceeds/.test((q('#oi-capacity') || { textContent: '' }).textContent || ''), ((q('#oi-capacity') || { textContent: '' }).textContent || '').slice(0, 200));
      app.closeToolWindow();
      // embedded / IoT: the repeatable failure experiment
      app.loadExampleNamed('ot-network.yaml');
      await tick();
      await app.enterExperiments();
      await tick();
      const run = app.runExperimentNow('cabinet-outage');
      await tick();
      check('embedded / IoT: the cabinet outage experiment runs on scenario time; every observation satisfied (the telemetry misses its rounds without the broker)', !!run && run.observations.every((o) => o.outcome === 'satisfied') && /5 observations: 5 satisfied/.test(q('#ex-progress')!.textContent || ''));
      await app.exitWorkspace();
      // timing: the method is explicit; NTP and PTP apart
      app.loadExampleNamed('timing-ptp.yaml');
      await tick();
      app.runCommand('analyze.checks');
      await tick();
      (q('#dc-evaluate') as HTMLElement).click();
      for (let k = 0; k < 40 && /not evaluated/.test(q('#dc-status')!.textContent || ''); k++) await tick();
      const ntp = q(':is(#toolwin, [data-an-root]) [data-exp-id="rt-ntp-gm-a"]') || Array.from(doc.querySelectorAll(':is(#toolwin, [data-an-root]) li, :is(#toolwin, [data-an-root]) tr')).find((x) => /NTP chain without grandmaster A/.test(x.textContent || '')) || null;
      check('timing: the router’s NTP chain without gm-a has no reference (its upstream is down), while the PLC’s PTP keeps gm-b', !!ntp && /violated/i.test(ntp.textContent || ''), ntp ? (ntp.textContent || '').slice(0, 200) : 'no row');
      app.closeToolWindow();
      app.mdoc!.markSaved();
    }

    // ---- bulk port edits: one VLAN change on several ports, previewed, one undo step
    {
      const bkYaml = 'netatlas: 1\ntitle: Bulk check\ndevices:\n  - id: sw\n    type: switch\n    interfaces:\n      - {id: p1, vlans: 10}\n      - {id: p2, vlans: 10}\n      - {id: p3, vlans: [10, 20], native: 10}\n';
      app.loadText(bkYaml, 'bulk-check.yaml', 'file');
      await tick();
      app.select('device:sw', true);
      await tick();
      const btn = q('#side [data-command="edit.bulk-ports"]') as HTMLButtonElement | null;
      check('a switch’s Inspector offers Bulk edit ports…', !!btn && !btn.disabled);
      btn!.click();
      await tick();
      const before = app.exportText();
      for (const p of ['p1', 'p2', 'p3']) (q(`#bulk-p-${p}`) as HTMLInputElement).checked = true;
      q('.bulk-grid')!.dispatchEvent(new Event('change', { bubbles: true }));
      const vin = q('#bulk-vlan') as HTMLInputElement;
      vin.value = '20';
      vin.dispatchEvent(new Event('input', { bubbles: true }));
      await tick();
      const rows = Array.from(doc.querySelectorAll('#bulk-preview tr[data-bulk-row]')).map((r) => r.textContent || '');
      check('… the preview: each port before and after, the one left as it is says why; nothing changed yet', /Preview: 2 of 3 ports change/.test(q('#bulk-count')!.textContent || '') && rows[0] === 'p1access 10trunk 10, 20 (native 10)' && /unchanged: already carries VLAN 20/.test(rows[2]) && app.exportText() === before, rows.join(' | '));
      (q('#bulk-apply') as HTMLElement).click();
      await tick();
      check('… Apply changes them; one undo step undoes every port', /\{id: p1, vlans: \[10, 20\], native: 10\}/.test(app.exportText()) && app.toolWindow() !== 'bulk');
      app.undo();
      await tick();
      check('… undone at once', app.exportText() === before);
      app.mdoc!.markSaved();
    }

    // ---- navigation by context: applications, VLANs and VRFs, each with a contextual focus
    {
      const nvYaml = 'netatlas: 1\ntitle: Navigation check\ndevices:\n  - id: r1\n    type: router\n    interfaces: [{id: a, ip: 10.0.0.1/24, vrf: blue}, {id: b, ip: 10.0.1.1/24}]\n  - {id: h1, type: server, interfaces: [{id: e0, ip: 10.0.0.2/24}], routes: [{prefix: 0.0.0.0/0, via: 10.0.0.1}]}\n  - {id: h2, type: endpoint, interfaces: [{id: e0, ip: 10.0.1.2/24}]}\nlinks:\n  - {id: l1, a: "r1:a", b: "h1:e0"}\n  - {id: l2, a: "r1:b", b: "h2:e0"}\n';
      app.loadText(nvYaml, 'nav-check.yaml', 'file');
      await tick();
      app.runCommand('find.browse');
      await tick();
      check('Find → Applications, VLANs and VRFs…: a window with each, counted; a VRF lists its devices', app.toolWindow() === 'browse' && /VRFs \(1\)/.test(q('#nav-vrfs summary')!.textContent || '') && /VRF blue/.test(q('#nav-vrfs')!.textContent || '') && /None in this model/.test(q('#nav-vlans')!.textContent || ''));
      (q('#nav-vrfs [data-nav="focus"]') as HTMLElement).click();
      await tick();
      const shown = Array.from(app.session!.shownDevices()).sort().join(',');
      check('… Focus on the VRF: its devices and their neighbours on its interfaces; h2 (outside it) is not shown', !!app.session!.state.focus && app.session!.state.focus.context!.kind === 'vrf' && shown === 'h1,r1', shown);
      app.exitFocus();
      app.closeToolWindow();
      app.mdoc!.markSaved();
    }

    // ---- collapsed groups: a group drawn as one box, its connections out of it to the box; display state only
    {
      const cgYaml = 'netatlas: 1\ntitle: Collapse check\ngroups:\n  - {id: lab, label: Lab}\ndevices:\n  - {id: a, type: endpoint, group: lab, interfaces: [{id: e0, ip: 10.0.0.1/24}]}\n  - {id: sw, type: switch, group: lab, interfaces: [{id: p1}, {id: p2}, {id: p3}]}\n  - {id: b, type: endpoint, group: lab, interfaces: [{id: e0, ip: 10.0.0.2/24}]}\n  - {id: c, type: endpoint, interfaces: [{id: e0, ip: 10.0.0.3/24}]}\nlinks:\n  - {id: l1, a: "a:e0", b: "sw:p1"}\n  - {id: l2, a: "b:e0", b: "sw:p2"}\n  - {id: l3, a: "c:e0", b: "sw:p3"}\n';
      app.loadText(cgYaml, 'collapse-check.yaml', 'file');
      app.setView('physical');
      await tick();
      const before = app.exportText();
      app.select('device:a', true);
      await tick();
      check('Collapse group: available for a device in a group; Expand group not yet', app.command('view.collapse')!.state(app).enabled && !app.command('view.expand')!.state(app).enabled);
      app.runCommand('view.collapse');
      await tick();
      const boxEl = q('.node[data-ref="device:⊞lab"]');
      check('… the group is one box labelled with what it holds; the cable out of it ends on the box; the inside ones are not drawn; the model is unchanged', !!boxEl && /Lab: 3 devices, 2 cables inside\s*\(collapsed\)\s*Collapsed group/.test(boxEl.textContent || '') && !!q('#viewport [data-ref="link:l3"]') && !q('#viewport [data-ref="link:l1"]') && !q('.node[data-ref="device:a"]') && app.exportText() === before, boxEl ? boxEl.textContent || '' : 'no box');
      app.select('device:⊞lab', true);
      await tick();
      check('… selecting the box selects its group; the Inspector offers Expand', app.session!.state.selected === 'group:lab' && !!q('#side [data-command="view.expand"]:not([disabled])'));
      (q('#side [data-command="view.expand"]') as HTMLElement).click();
      await tick();
      check('… Expand draws its devices again', !q('.node[data-ref="device:⊞lab"]') && !!q('.node[data-ref="device:a"]') && !!q('#viewport [data-ref="link:l1"]'));
      app.mdoc!.markSaved();
    }

    // ---- execution scopes: chosen in Start simulation; what runs, apart from what is drawn
    {
      const scYaml = 'netatlas: 1\ntitle: Scope check\ngroups:\n  - {id: lab, label: Lab}\ndevices:\n  - {id: a, type: endpoint, group: lab, interfaces: [{id: e0, ip: 10.0.0.1/24}]}\n  - {id: sw, type: switch, group: lab, interfaces: [{id: p1}, {id: p2}, {id: p3}]}\n  - {id: b, type: endpoint, group: lab, interfaces: [{id: e0, ip: 10.0.0.2/24}]}\n  - {id: c, type: endpoint, interfaces: [{id: e0, ip: 10.0.0.3/24}]}\nlinks:\n  - {id: l1, a: "a:e0", b: "sw:p1"}\n  - {id: l2, a: "b:e0", b: "sw:p2"}\n  - {id: l3, a: "c:e0", b: "sw:p3"}\n';
      app.loadText(scYaml, 'scope-check.yaml', 'file');
      await tick();
      app.select('group:lab');
      await tick();
      const choices = app.scopeChoices();
      void app.openStartDialog();
      await tick();
      const sel = q('#sim-pd-scope') as HTMLSelectElement | null;
      const opts = sel ? Array.from(sel.options).map((o) => o.textContent || '') : [];
      check('Start simulation: an Execution scope choice, the entire model first (the default), then the scopes that apply to the selection', !!sel && sel.value === '0' && opts[0] === 'Entire model' && opts.indexOf('Site or group: Lab') > 0 && /Runs every device \(4\)/.test(q('#sim-pd-scope-info')!.textContent || ''), opts.join(' | '));
      if (sel) {
        sel.value = String(opts.indexOf('Site or group: Lab'));
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      }
      await tick();
      check('… a scope says how many devices it runs and what leads out of it, behind an expansion', /Runs 3 of 4 devices/.test(q('#sim-pd-scope-info')!.textContent || '') && /Boundary: sw:p3 \(cable l3\) leads to c, not run/.test(q('#sim-pd-scope-detail')!.textContent || ''));
      (q('#modal [data-value="cancel"]') as HTMLElement).click();
      await tick();
      check('… Cancel starts nothing (never a simulation started by choosing)', !app.simulationOn());
      app.startProtocolSimulation({ scope: choices.find((x) => x.kind === 'group') });
      // (the status pills are drawn with the frame: draw one now)
      app.simController()!.refresh(true);
      await tick();
      const pill = q('.sim-power[data-device="c"]');
      check('a scoped simulation: the device outside is marked Not run (never shown as a participant); the panel counts what runs and what does not', !!pill && pill.getAttribute('data-power') === 'outside' && /Not run/.test(pill.textContent || '') && /Execution scope: Site or group: Lab\. 3 of 4 devices run, 1 not run/.test(q('#sim-scope')!.textContent || ''), pill ? pill.getAttribute('data-power') || '' : `no pill: sim ${app.simulationOn()}, pills ${doc.querySelectorAll('.sim-power').length}, node c ${!!q('.node[data-ref="device:c"]')}, scope ${q('#sim-scope') ? q('#sim-scope')!.textContent : 'none'}`);
      await app.exitSimulation();
      await tick();
      app.mdoc!.markSaved();
    }

    // ---- routing policy in the editor: collapsed by default, compact ordered rule tables, one undo step per change
    {
      app.loadExample(0);
      await tick();
      app.select('device:hq-rtr1');
      (q('[data-tab="edit"]') as HTMLElement).click();
      await tick();
      const before = app.exportText();
      const box = q('#side-body .rp-box[data-rp="bgp"]') as HTMLDetailsElement | null;
      check('a routing protocol’s policy is one collapsed line on its card (nothing on every device by default)', !!box && !box.open && /^Routing policy · none: every connected network is advertised, every route accepted$/.test(box.querySelector('summary')!.textContent || ''), box ? box.querySelector('summary')!.textContent || '' : 'no box');
      check('… OSPF (link-state) has no export rules to edit', !!q('#side-body .rp-box[data-rp="ospf"] [data-rules="import"]') && !q('#side-body .rp-box[data-rp="ospf"] [data-rules="export"]'));
      (q('#side-body .rp-box[data-rp="bgp"] [data-rules="export"] [data-act="rule-add"][data-v="deny"]') as HTMLElement).click();
      await tick();
      const after = app.exportText();
      const row = q('#side-body .rp-box[data-rp="bgp"] [data-rules="export"] .rule-table tbody tr');
      check('… “+ deny rule” adds an ordered rule with the action chosen (flow style), the box opens with its table', /export: \[\{action: deny\}\]|export:\n\s+- \{action: deny\}/.test(after) && !!row && (q('#side-body .rp-box[data-rp="bgp"]') as HTMLDetailsElement).open && /export 1 rule/.test(q('#side-body .rp-box[data-rp="bgp"] summary')!.textContent || ''), after.slice(after.indexOf('bgp:'), after.indexOf('bgp:') + 120));
      app.undo();
      await tick();
      check('… undo removes it (one step)', app.exportText() === before);
      // a network policy: none on the router until its default action is chosen
      const np = q('#side-body .np-box') as HTMLDetailsElement | null;
      check('a network policy is one collapsed line too: none written, it forwards everything it routes', !!np && !np.open && /^Network policy · none: it forwards everything it routes$/.test(np.querySelector('summary')!.textContent || ''), np ? np.querySelector('summary')!.textContent || '' : 'no box');
      const start = q('#side-body .np-box select[data-t="np-add"]') as HTMLSelectElement;
      start.value = 'deny';
      start.dispatchEvent(new Event('change', { bubbles: true }));
      await tick();
      check('… choosing its default action starts it (policy: {default: deny}), the box stays open with its rule table', /policy:\n\s+default: deny/.test(app.exportText()) && (q('#side-body .np-box') as HTMLDetailsElement).open && !!q('#side-body .np-box [data-rules="policy"] [data-act="rule-add"][data-v="permit"]'));
      (q('#side-body .np-box [data-act="rule-add"][data-v="permit"]') as HTMLElement).click();
      await tick();
      const src = q('#side-body .np-box .rule-table tbody tr input[data-t="csv"]') as HTMLInputElement;
      src.value = 'hq-core1, hq-core2';
      src.dispatchEvent(new Event('change', { bubbles: true }));
      await tick();
      check('… a rule: action, source (a short list as text), in order', /rules:\n\s+- \{action: permit, source: \[hq-core1, hq-core2\]\}/.test(app.exportText()), app.exportText().slice(app.exportText().indexOf('policy:'), app.exportText().indexOf('policy:') + 120));
      app.undo();
      app.undo();
      app.undo();
      await tick();
      check('… undo, step by step, back to no policy', app.exportText() === before);
      app.select(null);
      app.mdoc!.markSaved();
    }

    // ------------------------------------------------ documentation links (doc:)
    {
      app.loadText(
        [
          'netatlas: 1',
          'doc_base: file:///srv/netdocs',
          'devices:',
          '  - {id: a, type: router, doc: runbooks/a.pdf, interfaces: [{id: e0, ip: 10.0.0.1/24}]}',
          '  - {id: b, type: router, doc: "javascript:alert(1)", interfaces: [{id: e0, ip: 10.0.0.2/24}]}',
          'links:',
          '  - {id: l1, a: "a:e0", b: "b:e0", doc: "https:' + '//wiki.example/l1"}',
        ].join('\n'),
        'doc-links.yaml',
        'file',
      );
      app.setView('physical');
      await tick(30);
      const icons = Array.from(doc.querySelectorAll('#viewport .doc-link'));
      const of = (ref: string): Element | undefined => icons.find((e) => e.getAttribute('data-doc-of') === ref);
      check('doc: a link icon for the device and the cable; none for a refused link', !!of('device:a') && !!of('link:l1') && !of('device:b'), icons.map((e) => e.getAttribute('data-doc-of')).join());
      check('… the icons carry the URL as data only: nothing on screen has an href', !doc.querySelector('#viewport [href]') && !!of('device:a') && of('device:a')!.getAttribute('data-doc') === 'file:///srv/netdocs/runbooks/a.pdf');
      const win = doc.defaultView as Window;
      const origOpen = win.open;
      const opened: Array<[string, string, string]> = [];
      (win as unknown as { open: (u?: string, t?: string, f?: string) => null }).open = (u?: string, t?: string, f?: string) => {
        opened.push([String(u), String(t), String(f)]);
        return null;
      };
      try {
        const icon = of('link:l1');
        const box = icon ? (icon.querySelector('.doc-box') as Element) : null;
        if (box) {
          const r = box.getBoundingClientRect();
          const at = { bubbles: true, cancelable: true, button: 0, pointerId: 21, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
          box.dispatchEvent(new PointerEvent('pointermove', at));
          const tip = q('#tooltip') as HTMLElement;
          check('… the pointer over the icon shows the configured URL', !!tip && !tip.hidden && Array.prototype.some.call(tip.children, (l: Element) => l.textContent === 'https:' + '//wiki.example/l1'), tip ? tip.textContent || '' : '');
          box.dispatchEvent(new PointerEvent('pointerdown', at));
          box.dispatchEvent(new PointerEvent('pointerup', at));
          await tick();
        }
        check('… a click on the icon opens the link in a new tab, without opener or referrer', opened.length === 1 && opened[0][0] === 'https:' + '//wiki.example/l1' && opened[0][1] === '_blank' && /noopener/.test(opened[0][2]) && /noreferrer/.test(opened[0][2]), JSON.stringify(opened));
        check('… and selects nothing', !app.session!.state.selected, String(app.session!.state.selected));
        check('… a refused URL is never opened', !app.openDocLink('javascript:alert(1)') && !app.openDocLink('data:text/html,x') && opened.length === 1);
      } finally {
        win.open = origOpen;
      }
      const svg = app.exportSvg();
      check('… the SVG export makes each icon a hyperlink to its URL', svg.indexOf('href="file:///srv/netdocs/runbooks/a.pdf"') >= 0 && svg.indexOf('href="https:' + '//wiki.example/l1"') >= 0 && !/href="javascript:/i.test(svg));
      app.mdoc!.markSaved();
    }

    const perf = (doc.defaultView as Window).performance;
    const resources = perf && perf.getEntriesByType ? perf.getEntriesByType('resource').length : 0;
    check('no network resources requested', resources === 0, String(resources));
    check('no CSP violations', violations === 0, String(violations));

    app.mdoc!.markSaved();
    app.loadExample(0);
  } catch (e) {
    check('self-test crashed', false, String((e as Error).stack || e));
  } finally {
    URL.createObjectURL = origCreate;
    HTMLAnchorElement.prototype.click = origClick;
  }

  const pass = checks.every((c) => c.ok);
  const out = doc.getElementById('selftest') as HTMLElement;
  out.hidden = false;
  out.textContent = JSON.stringify({ pass, total: checks.length, failed: checks.filter((c) => !c.ok), checks, downloads }, null, 1);
  doc.body.setAttribute('data-selftest', pass ? 'pass' : 'fail');
  return checks;
}
