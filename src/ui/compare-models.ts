/**
 * File → Compare with model…: the open model against another file, in a tool window beside the diagram. Left what was
 * edited (Model differences), right what that does (Functional differences), each line in the words of
 * analysis/comparison.ts, which the saved HTML and CSV use too.
 *
 * The other file is read from this computer and only read: the open model, its file and its unsaved changes stay as they
 * are. The open model is "before", the file "after". A line whose object the open model has selects it in the diagram; an
 * added object is listed only. The comparison stays as computed: after an edit the window says so and offers to compare
 * again. Model text reaches the page as text nodes only.
 */
import { DIRECTION, PART_NONE, Comparison, ComparedSide, cableNotes, changeNote, compareModels, completed, uncounted, comparisonCsv, comparisonHtml, countsText, issueText, objectName, sideName } from '../analysis/comparison';
import { FunctionalPart, FunctionalRow, PART_TITLE } from '../analysis/functional-diff-text';
import { WeakSpotsDiff } from '../analysis/functional-diff';
import { ObjectDiff, fieldText, notComparable } from '../analysis/model-diff';
import { LoadResult, loadModel } from '../validation/validate';
import type { DialogOpts } from './dialogs';
import { el } from './dom';
import { downloadText, pictureBaseName, readTextFile } from './files';
import type { ToolWindowOpts } from './toolwindow';

export interface CompareModelsHost {
  doc: Document;
  /** the open model as it is now, with its unsaved changes (null: none) */
  open(): { result: LoadResult; fileName: string } | null;
  appVersion(): string;
  /** the id of the tool window that is open */
  toolWindow(): string;
  openWindow(o: ToolWindowOpts): void;
  replaceWindowBody(body: HTMLElement): void;
  dialog(o: DialogOpts): Promise<string>;
  toast(text: string): void;
  /** does the open model have this object? */
  has(ref: string): boolean;
  /** select it, and bring it into view */
  show(ref: string): void;
}

/** The window's id (its remembered place, App.refreshWindow). */
export const COMPARE_WINDOW = 'compare';
/** A list longer than this is cut on screen, with a button for the rest. */
export const SHOWN_AT_FIRST = 300;
/** A longer text is cut on screen; the saved files have all of it. */
const CLIP = 400;

const clip = (t: string): string => (t.length > CLIP ? t.slice(0, CLIP).replace(/[\ud800-\udbff]$/, '') + ` … (${t.length - CLIP} more characters; Save comparison… has them all)` : t);

export class CompareModels {
  private other: { result: LoadResult; name: string } | null = null;
  private shown: Comparison | null = null;
  /** the weak spots still being counted, in slices (null: none), and who waits for them */
  private counting: WeakSpotsDiff | null = null;
  private waiting: Array<() => void> = [];
  /** the open model the comparison was computed on */
  private basis: LoadResult['model'] = null;
  private wasOutdated = false;
  /** the lists shown whole */
  private whole = new Set<string>();

  constructor(private readonly host: CompareModelsHost) {}

  /** The comparison on screen (null: none). */
  current(): Comparison | null {
    return this.host.toolWindow() === COMPARE_WINDOW ? this.shown : null;
  }

  /** Compare the open model with a file the user chose. Resolves with whether the window shows the comparison. */
  async compareFile(file: File): Promise<boolean> {
    const basis = this.host.open();
    const r = await readTextFile(file);
    const now = this.host.open();
    // (the model was closed or replaced while the file was read)
    if (!basis || !now || basis.fileName !== now.fileName) return false;
    if ('error' in r) {
      this.refuse(file.name, [r.error]);
      return false;
    }
    return this.compareText(r.text, file.name);
  }

  compareText(text: string, name: string): boolean {
    this.other = { result: loadModel(text), name };
    this.whole.clear();
    return this.compute() && this.openWindow();
  }

  /** Compute the comparison; when the two can't be compared, say why instead. */
  private compute(): boolean {
    const a = this.host.open();
    const b = this.other;
    if (!a || !b) return false;
    const why = notComparable(a.result, b.result);
    if (why.length) {
      this.refuse(b.name, why.map((w) => `${w.side === 'before' ? 'The open model' : `“${b.name}”`}${w.line ? `, line ${w.line}` : ''}: ${w.message}`));
      return false;
    }
    this.shown = compareModels(a.result, b.result, { before: a.fileName, after: b.name }, true);
    this.countWeak(a.result.model as NonNullable<LoadResult['model']>, b.result.model as NonNullable<LoadResult['model']>);
    this.basis = a.result.model;
    this.wasOutdated = false;
    return true;
  }

  /** Count the weak spots of both models in slices: the window is there at once, and its part follows. */
  private countWeak(before: NonNullable<LoadResult['model']>, after: NonNullable<LoadResult['model']>): void {
    const win = this.host.doc.defaultView;
    const job = new WeakSpotsDiff(before, after);
    this.counting = job;
    const tick = (): void => {
      // (the window was closed, or compares again)
      if (this.counting !== job) return;
      const d = this.host.doc;
      const part = d.querySelector('[data-cmp-part="weak"]');
      try {
        if (!job.step()) {
          (win as Window).setTimeout(tick, 0);
          return;
        }
      } catch (e) {
        // (Save must not wait for ever: the rest of the comparison stands, and the part says what it lacks)
        this.shown = uncounted(this.shown as Comparison);
        if (part) part.replaceWith(this.part(this.shown, 'weak'));
        this.stopCounting();
        throw e;
      }
      this.shown = completed(this.shown as Comparison, job.result as NonNullable<WeakSpotsDiff['result']>);
      if (part) part.replaceWith(this.part(this.shown, 'weak'));
      const counts = d.getElementById('cmp-counts');
      if (counts) counts.textContent = countsText(this.shown);
      this.stopCounting();
    };
    if (win) win.setTimeout(tick, 0);
    else while (this.counting) tick();
  }

  private stopCounting(): void {
    this.counting = null;
    for (const f of this.waiting.splice(0)) f();
  }

  /** Resolves when nothing is being counted any more. */
  counted(): Promise<void> {
    return new Promise((done) => (this.counting ? void this.waiting.push(done) : done()));
  }

  private refuse(name: string, reasons: string[]): void {
    const d = this.host.doc;
    void this.host.dialog({
      title: 'Could not compare the models',
      body: [`“${name}” was not compared. Your open model is unchanged.`, el(d, 'ul', { class: 'issue-list', id: 'cmp-refused' }, reasons.map((t) => el(d, 'li', { class: 'error' }, [clip(t)])))],
      buttons: [{ label: 'OK', value: 'ok', kind: 'primary' }],
    });
  }

  private openWindow(): boolean {
    this.host.openWindow({ id: COMPARE_WINDOW, title: 'Compare with model', body: this.body(), width: 820, height: 560, focus: '#cmp-save', onClose: () => this.closed() });
    return true;
  }

  private closed(): void {
    this.stopCounting();
    this.shown = null;
    this.other = null;
    this.basis = null;
    this.whole.clear();
  }

  private outdated(): boolean {
    const a = this.host.open();
    return !a || a.result.model !== this.basis;
  }

  /** The model or the mode changed: say so once, the comparison stays as computed. */
  refresh(): void {
    if (!this.shown || this.outdated() === this.wasOutdated) return;
    this.wasOutdated = !this.wasOutdated;
    this.host.replaceWindowBody(this.body());
  }

  /** Compare the open model, as it is now, with the same file content again. */
  again(): void {
    if (!this.compute()) return;
    this.host.replaceWindowBody(this.body());
    const b = this.host.doc.getElementById('cmp-save');
    if (b) b.focus();
    this.host.toast(`Compared again: ${countsText(this.shown as Comparison)}.`);
  }

  /** Save comparison…: which kind of file, then the download. */
  async save(): Promise<boolean> {
    const c = this.shown;
    if (!c) return false;
    const pick = await this.host.dialog({
      title: 'Save comparison',
      body: [
        'Save everything this window lists, with nothing folded or cut.',
        el(this.host.doc, 'p', { class: 'muted small' }, ['HTML: one page to read or print. CSV: one line per difference, for a spreadsheet. Both hold text of the two models; secrets are left out.']),
      ],
      buttons: [{ label: 'Cancel', value: 'cancel' }, { label: 'CSV', value: 'csv' }, { label: 'HTML', value: 'html', kind: 'primary' }],
    });
    if (pick !== 'html' && pick !== 'csv') return false;
    // (the file has the weak spots too)
    if (this.counting) {
      this.host.toast('Counting the weak spots, then the file is saved …');
      await this.counted();
    }
    return this.shown ? this.saveAs(this.shown, pick) : false;
  }

  private saveAs(c: Comparison, kind: 'html' | 'csv'): boolean {
    const name = `${pictureBaseName(c.before.file)}-comparison.${kind}`;
    downloadText(this.host.doc, kind === 'html' ? comparisonHtml(c, { version: this.host.appVersion() }) : comparisonCsv(c), name, kind === 'html' ? 'text/html' : 'text/csv');
    this.host.toast(`Saved “${name}”.`);
    return true;
  }

  // ------------------------------------------------------------ the window's content

  private body(): HTMLElement {
    const d = this.host.doc;
    const c = this.shown as Comparison;
    const save = el(d, 'button', { type: 'button', id: 'cmp-save', 'aria-haspopup': 'dialog', title: 'Save this comparison as an HTML page or a CSV file' }, ['Save comparison…']);
    save.addEventListener('click', () => void this.save());
    const box = el(d, 'div', { class: 'cmp-win' }, [
      el(d, 'div', { class: 'cmp-head' }, [
        el(d, 'div', { class: 'cmp-what' }, [el(d, 'strong', { id: 'cmp-with' }, [`Compared with ${sideName(c.after)}`]), ' ', el(d, 'span', { id: 'cmp-counts', class: 'muted' }, [countsText(c)])]),
        save,
      ]),
    ]);
    if (this.wasOutdated) {
      const again = el(d, 'button', { type: 'button', id: 'cmp-again' }, ['Compare again']);
      again.addEventListener('click', () => this.again());
      box.appendChild(el(d, 'p', { class: 'an-outdated', id: 'cmp-outdated' }, [el(d, 'span', {}, ['Outdated:']), ' the open model was edited after this comparison. ', again]));
    }
    for (const x of [this.errors(c.before, 'The open model'), this.errors(c.after, sideName(c.after))]) if (x) box.appendChild(x);
    box.appendChild(el(d, 'p', { class: 'muted small' }, [DIRECTION + ' Click an object to select it in the diagram.']));
    box.appendChild(el(d, 'div', { class: 'cmp-cols' }, [this.modelColumn(c), this.functionalColumn(c)]));
    return box;
  }

  private errors(s: ComparedSide, what: string): HTMLElement | null {
    const n = s.errors.length;
    if (!n) return null;
    const d = this.host.doc;
    return el(d, 'details', { class: 'cmp-errors', ...(n <= 10 ? { open: '' } : {}) }, [
      el(d, 'summary', {}, [`${what} has ${n} error${n === 1 ? '' : 's'}: compared as far as it could be read`]),
      el(d, 'ul', { class: 'issue-list' }, s.errors.map((e) => el(d, 'li', { class: 'error' }, [clip(issueText(e))]))),
    ]);
  }

  private modelColumn(c: Comparison): HTMLElement {
    const d = this.host.doc;
    const col = el(d, 'section', { class: 'cmp-col', id: 'cmp-model', 'aria-labelledby': 'cmp-model-h' }, [el(d, 'h3', { id: 'cmp-model-h' }, ['Model differences'])]);
    if (c.model.objects.length) this.fill(col, 'objects', c.model.objects, 'Model differences', (o) => this.object(o, c.rows));
    else col.appendChild(el(d, 'p', { class: 'muted', id: 'cmp-model-none' }, ['No differences in the model itself.']));
    if (c.model.display.length) {
      const fold = el(d, 'details', { id: 'cmp-layout', class: 'cmp-layout', ...(this.whole.has('display') ? { open: '' } : {}) }, [el(d, 'summary', {}, [`Layout and views (${c.counts.display})`])]) as HTMLDetailsElement;
      this.fill(fold, 'display', c.model.display, 'Layout and views', (o) => this.object(o, []));
      col.appendChild(fold);
    }
    return col;
  }

  private functionalColumn(c: Comparison): HTMLElement {
    const d = this.host.doc;
    const col = el(d, 'section', { class: 'cmp-col', id: 'cmp-functional', 'aria-labelledby': 'cmp-functional-h' }, [el(d, 'h3', { id: 'cmp-functional-h' }, ['Functional differences'])]);
    for (const p of ['services', 'weak', 'configuration', 'findings'] as FunctionalPart[]) col.appendChild(this.part(c, p));
    return col;
  }

  private part(c: Comparison, p: FunctionalPart): HTMLElement {
    const d = this.host.doc;
    const rows = c.rows.filter((r) => r.part === p);
    const box = el(d, 'div', { 'data-cmp-part': p }, [el(d, 'h4', {}, [PART_TITLE[p]])]);
    if (!rows.length) box.appendChild(el(d, 'p', { class: 'muted cmp-none' }, [PART_NONE[p]]));
    else this.fill(box, p, rows, PART_TITLE[p], (r) => this.row(r));
    return box;
  }

  /** A list, cut after SHOWN_AT_FIRST entries until the button under it is pressed. */
  private fill<T>(into: HTMLElement, id: string, items: readonly T[], label: string, one: (x: T) => HTMLElement): void {
    const d = this.host.doc;
    const ul = el(d, 'ul', { class: 'cmp-list', 'aria-label': label });
    const cut = !this.whole.has(id) && items.length > SHOWN_AT_FIRST;
    for (const x of cut ? items.slice(0, SHOWN_AT_FIRST) : items) ul.appendChild(one(x));
    into.appendChild(ul);
    if (!cut) return;
    const more = el(d, 'button', { type: 'button', class: 'cmp-more', 'data-cmp-more': id }, [`Show the other ${items.length - SHOWN_AT_FIRST}`]);
    more.addEventListener('click', () => {
      this.whole.add(id);
      const rest = items.slice(SHOWN_AT_FIRST).map(one);
      for (const x of rest) ul.appendChild(x);
      more.remove();
      const first = (rest[0].querySelector('button') || rest[0]) as HTMLElement;
      if (first === rest[0]) first.tabIndex = -1;
      first.focus();
    });
    into.appendChild(more);
  }

  /** The name of a line: a button when the open model has the object, else text. */
  private name(text: string, ref: string | undefined): HTMLElement {
    const d = this.host.doc;
    if (!ref || !this.host.has(ref)) return el(d, 'span', { class: 'cmp-name' }, [clip(text)]);
    const b = el(d, 'button', { type: 'button', class: 'link cmp-name', 'data-cmp-ref': ref, title: 'Select it in the diagram' }, [clip(text)]);
    b.addEventListener('click', () => {
      if (this.host.has(ref)) this.host.show(ref);
      else this.host.toast('The open model no longer has this object.');
    });
    return b;
  }

  private object(o: ObjectDiff, rows: readonly FunctionalRow[]): HTMLElement {
    const d = this.host.doc;
    const say = changeNote(o);
    const li = el(d, 'li', { 'data-change': o.change }, [this.name(objectName(o), o.ref.before), ' ', el(d, 'span', { class: `cmp-chip cmp-${o.change}` }, [o.change])]);
    if (say) li.appendChild(el(d, 'span', { class: 'cmp-say' }, [' ' + clip(say)]));
    if (o.about) li.appendChild(el(d, 'div', { class: 'cmp-line muted' }, [clip(o.about)]));
    for (const f of o.fields) li.appendChild(el(d, 'div', { class: 'cmp-line' }, [clip((f.path ? f.path + ': ' : '') + fieldText(f))]));
    for (const t of cableNotes(o, rows)) li.appendChild(el(d, 'div', { class: 'cmp-line cmp-note' }, ['Note: ' + clip(t)]));
    if (o.children.length) li.appendChild(el(d, 'ul', { class: 'cmp-list' }, o.children.map((x) => this.object(x, rows))));
    return li;
  }

  private row(r: FunctionalRow): HTMLElement {
    const d = this.host.doc;
    return el(d, 'li', { 'data-kind': r.kind }, [
      this.name(r.subject, r.in === 'after' ? undefined : r.ref),
      ' ',
      el(d, 'span', { class: r.kind === 'unchanged' || r.kind === 'note' ? 'muted' : r.kind === 'not_comparable' ? 'cmp-warn' : 'cmp-result' }, [clip(r.text)]),
      ...r.details.map((t) => el(d, 'div', { class: 'cmp-line muted' }, [clip(t)])),
    ]);
  }
}
