/**
 * What every section of the in-browser self-test (src/app/selftest.ts) shares:
 * the list of checks and `check`, the DOM helpers, the captured downloads and
 * the examples. The runner creates it once per run; the sections get it as
 * their only argument.
 */
import type { Model } from '../../model/types';
import { search } from '../../model/queries';
import { addressInventory } from '../../model/addresses';
import type { Example } from '../../generated/examples';
import type { App } from '../../ui/app';
import { drawnProblems as drawnProblemsOf } from '../drawn-check';

export interface Check {
  name: string;
  ok: boolean;
  detail?: string;
}

export const tick = (ms = 0): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * Wait for work the browser does in real time, such as reading a file. The run's timers are virtual time: ticks can be used up in an
 * instant, before a busy machine has read anything, and a page that only awaits (no timer, no task) lets Chrome skip to the end of
 * the run's time budget and stop it. Messages the page sends itself keep it busy without using any virtual time. Work that never
 * ends is stopped by the real-time timeout of scripts/browser-selftest.mjs, which names the section.
 */
export async function inRealTime<T>(work: Promise<T>): Promise<T> {
  let settled = false;
  const done = (): void => void (settled = true);
  work.then(done, done);
  const { port1, port2 } = new MessageChannel();
  while (!settled) {
    await new Promise<void>((next) => {
      port1.onmessage = () => next();
      port2.postMessage(0);
    });
  }
  port1.close();
  return work;
}

/** The refs Find lists for a query (all of them). */
export function searchHits(model: Model, query: string): string[] {
  return search(model, query, 200).map((x) => x.ref);
}

/** The examples of the test build; the runner passes them, so only it imports the internal ones. */
export interface SelfTestExamples {
  /** every example the test build has: the public catalog, then the internal test examples */
  ALL_EXAMPLES: Example[];
  /** the test fixtures (examples that are not in any menu) */
  FIXTURES: Example[];
  /** an example (public or internal) by its file name */
  exampleNamed: (name: string) => { name: string; text: string } | undefined;
}

export type SelfTestContext = ReturnType<typeof createContext>['ctx'];

/**
 * The shared state of one run. It starts capturing downloads and counting CSP
 * violations at once; `restore` gives the page its own download functions back.
 */
export function createContext(app: App, doc: Document, examples: SelfTestExamples) {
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
  /**
   * Open a category (a folded section) of the Edit form by its `data-group` key, as the code opens one
   * (`data-auto-open`: the Inspector does not remember it as the person's choice), and return it. A check that
   * clicks, focuses or measures inside a category calls this first: a closed `<details>` has no layout.
   * Never click the summary instead: a category that was open already would be closed by it.
   */
  const openCategory = (key: string): HTMLDetailsElement | null => {
    const d = q(`#side-body [data-group="${key}"]`) as HTMLDetailsElement | null;
    if (d && d.tagName === 'DETAILS' && !d.open) {
      d.setAttribute('data-auto-open', '');
      d.open = true;
    }
    return d;
  };
  /** the notes of the Edit form that a person sees: hints, help lines and small notes (what the 90-character rule and the "visible hints" check read) */
  const visibleNotes = (root: ParentNode = doc): HTMLElement[] =>
    (Array.prototype.slice.call(root.querySelectorAll('#side-body .help, #side-body .muted.small:not(.used-by)')) as HTMLElement[]).filter((e) => e.getClientRects().length > 0 && !e.closest('details:not([open]) > :not(summary)') && !!(e.textContent || '').trim());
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
   * The Auto-arrange options' look: 'done' = one option pressed (the matching one), aria-disabled and still focusable, the others
   * available unless they give the same positions; 'todo' = nothing pressed, all three available;
   * 'pending' = the status is still being decided (a large view: App.updateLayoutStatus), never taken for 'todo'.
   */
  const arrangeLook = (): string => {
    if (!app.layoutStatusSettled()) return 'pending';
    const bs = STRATS.map(arrangeBtn);
    const pressed = bs.filter((b) => b.getAttribute('aria-pressed') === 'true');
    if (pressed.length === 1 && pressed[0].getAttribute('aria-disabled') === 'true' && !pressed[0].disabled && pressed[0].classList.contains('current') && bs.every((b) => b === pressed[0] || b.disabled === b.classList.contains('same'))) return 'done';
    if (!pressed.length && bs.every((b) => !b.disabled && !b.hasAttribute('aria-disabled') && !b.classList.contains('current'))) return 'todo';
    return 'other: ' + bs.map((b) => `${b.getAttribute('data-strategy')} pressed=${b.getAttribute('aria-pressed')} disabled=${b.disabled} aria-disabled=${b.getAttribute('aria-disabled')}`).join(', ');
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
  // An entry is added the moment the anchor is clicked (the counts and names are exact at once); a text file's `text` is filled
  // in when its blob has been read, which takes real time that virtual time does not wait for: a check that reads `text`
  // awaits `ready` first (never a count of ticks).
  const downloads: Array<{ name: string; text: string; ready: Promise<void> }> = [];
  /** downloaded files that are not text (PNG pictures, PDF files), by file name */
  const pictures = new Map<string, Blob>();
  const origCreate = URL.createObjectURL;
  const pendingBlobs: Blob[] = [];
  URL.createObjectURL = (b: Blob | MediaSource): string => {
    pendingBlobs.push(b as Blob);
    return 'blob:selftest';
  };
  const download = (name: string, read: Promise<string>): { name: string; text: string; ready: Promise<void> } => {
    const d = { name, text: '', ready: Promise.resolve() };
    // (not enumerable: the run's result lists the downloads as data)
    Object.defineProperty(d, 'ready', { value: read.then((t) => void (d.text = t)), enumerable: false });
    return d;
  };
  const origClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement): void {
    const blob = pendingBlobs.shift();
    if (!blob) return;
    if (blob.type === 'image/png' || blob.type === 'application/pdf') {
      pictures.set(this.download, blob);
      downloads.push(download(this.download, Promise.resolve('')));
    } else downloads.push(download(this.download, blob.text()));
  };
  const lastDownload = async (): Promise<{ name: string; text: string } | undefined> => {
    await tick(30);
    const d = downloads[downloads.length - 1];
    if (d) await d.ready;
    return d;
  };
  const textsOf = (sel: string): string[] => Array.prototype.map.call(doc.querySelectorAll(sel), (e: Element) => (e.textContent || '').trim()) as string[];
  /** show the entries of every section of the model outline (the tests below pick entries from all of them) */
  const expandOutline = (): void => {
    for (let n = 0; n < 2 && q('#outline [data-section][data-folded="true"]'); n++) click('#outline [data-act="fold-all"]');
  };

  const ctx = {
    app,
    doc,
    ...examples,
    checks,
    check,
    count,
    q,
    click,
    setField,
    openCategory,
    visibleNotes,
    answerDialog,
    status,
    arrangeBtn,
    STRATS,
    shown,
    AUTO_RE,
    MANUAL_MSG,
    arrangeLook,
    shows,
    drawnProblems,
    missingAddresses,
    downloads,
    pictures,
    lastDownload,
    textsOf,
    expandOutline,
    /** the number of CSP violations reported so far */
    get violations(): number {
      return violations;
    },
  };
  const restore = (): void => {
    URL.createObjectURL = origCreate;
    HTMLAnchorElement.prototype.click = origClick;
  };
  return { ctx, restore };
}
