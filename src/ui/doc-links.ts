/**
 * Documentation links (`doc:`, model/doc-link.ts) in the UI: what the
 * pointer over a link icon shows, the menu that offers an object's links
 * when it has several, and the hyperlinks of the SVG export.
 * The scene's icon names its object (`data-doc-of`); the URLs are always
 * taken from the model (docsOf: validated and resolved there), never read
 * back from the page, so no text of the page can become an `href` or be
 * opened. The menu's entries hold no URL either: a click takes the entry's
 * link from the model again, and opens it only while it is still the one
 * shown.
 */
import { DOC_BADGE, docRawOf, docsOf } from '../diagram/doc-badges';
import { DocSuggestion, docExportHref, docHref, docLabel, docOpenUrl } from '../model/doc-link';
import { Model } from '../model/types';
import { SVG_NS, el } from './dom';

/** One link of an object: as written, and as it is opened (resolved against `doc_base`). */
export interface DocEntry {
  raw: string;
  href: string;
}

/** `ref`'s allowed documentation links, in their order: as written and resolved (refused ones left out). */
export function docEntriesOf(model: Model, ref: string): DocEntry[] {
  return docEntries(docRawOf(model, ref), model.docBase);
}

/** The allowed links of a list as written, resolved against `base`; each once. */
export function docEntries(raws: ReadonlyArray<string>, base?: string): DocEntry[] {
  const out: DocEntry[] = [];
  for (const raw of raws) {
    const href = docHref(raw, base);
    if (href && !out.some((e) => e.href === href)) out.push({ raw: raw.trim(), href });
  }
  return out;
}

/** The tooltip of `ref`'s link icon: the URL as configured, where it leads when that differs (a relative link), and what a click does; for several links, each. */
export function docTipLines(model: Model, ref: string, pageBase: string): string[] {
  const entries = docEntriesOf(model, ref);
  if (!entries.length) {
    const raw = docRawOf(model, ref);
    return [raw[0] || '', 'Not an allowed link: only http:, https: and file: links open'];
  }
  if (entries.length > 1) {
    const lines = [`${entries.length} documentation links:`];
    for (const e of entries) lines.push('• ' + e.raw);
    lines.push('Click to choose one to open in a new tab');
    return lines;
  }
  const { raw, href } = entries[0];
  const url = docOpenUrl(href, pageBase);
  if (!url) return [raw, 'Not an allowed link: only http:, https: and file: links open'];
  const lines = [raw];
  if (url !== raw) lines.push('Opens ' + url);
  lines.push('Click to open in a new tab');
  return lines;
}

/**
 * In an exported picture: the icon of an object with one link becomes a
 * hyperlink to its URL (as the diagram has it: a relative link stays
 * relative, to where the file is kept), with the URL as its tooltip. The
 * icon of an object with several links can't open a menu in a picture: it
 * becomes one small icon per link, each a hyperlink to its own URL with that
 * URL as its tooltip (as draw.io's export has them). An icon whose object has no allowed link is left as it is.
 * Returns the number of icons that carry their links.
 */
export function linkDocIcons(svg: Element, doc: Document, model: Model): number {
  const icons = svg.querySelectorAll('.doc-link[data-doc-of]');
  let n = 0;
  for (let i = 0; i < icons.length; i++) {
    const g = icons[i];
    // as every export writes it: the parsed URL (docExportHref), never the text as written
    const hrefs = docsOf(model, g.getAttribute('data-doc-of') || '')
      .map((h) => docExportHref(h))
      .filter((h): h is string => h !== null);
    if (!hrefs.length || !g.parentNode) continue;
    if (hrefs.length > 1) {
      // several links: the stacked icon of the screen can't open a menu in a picture, so one small icon per link, side by side from the front box
      const box = g.querySelector('.doc-box:not(.doc-back)');
      const glyph = g.querySelector('.doc-glyph');
      const parent = g.parentNode;
      const row = doc.createElementNS(SVG_NS, 'g');
      row.setAttribute('class', 'doc-links');
      row.setAttribute('data-doc-of', g.getAttribute('data-doc-of') || '');
      hrefs.forEach((href, k) => {
        const a = doc.createElementNS(SVG_NS, 'a');
        a.setAttribute('href', href);
        a.setAttribute('target', '_blank');
        a.setAttribute('rel', 'noopener noreferrer');
        const t = doc.createElementNS(SVG_NS, 'title');
        t.textContent = href;
        a.appendChild(t);
        const one = doc.createElementNS(SVG_NS, 'g');
        one.setAttribute('class', 'doc-link');
        one.setAttribute('data-doc-of', g.getAttribute('data-doc-of') || '');
        one.setAttribute('data-doc-count', '1');
        if (k) one.setAttribute('transform', `translate(${k * (DOC_BADGE + 3)} 0)`);
        if (box) one.appendChild(box.cloneNode(true));
        if (glyph) one.appendChild(glyph.cloneNode(true));
        a.appendChild(one);
        row.appendChild(a);
      });
      parent.insertBefore(row, g);
      parent.removeChild(g);
      n++;
      continue;
    }
    const title = doc.createElementNS(SVG_NS, 'title');
    const a = doc.createElementNS(SVG_NS, 'a');
    a.setAttribute('href', hrefs[0]);
    a.setAttribute('target', '_blank');
    a.setAttribute('rel', 'noopener noreferrer');
    title.textContent = hrefs[0];
    a.appendChild(title);
    g.parentNode.insertBefore(a, g);
    a.appendChild(g);
    n++;
  }
  return n;
}

/**
 * The menu of an object's documentation links (role="menu"), next to what
 * opened it: one entry per link, its short name (docLabel) with the full URL
 * as its title. Arrow keys, Home and End move, Enter or a click opens the
 * entry's link in a new tab, Esc closes it and gives the focus back.
 * `resolve` gives the object's links from the model; a choice is opened
 * only while that entry still is the link it showed.
 */
export class DocMenu {
  private box: HTMLElement | null = null;
  private outside: ((e: Event) => void) | null = null;

  constructor(
    private doc: Document,
    private openLink: (href: string) => boolean,
  ) {}

  isOpen(): boolean {
    return !!this.box;
  }

  /** Open the menu of `entries` beside `at` (a rectangle on screen); `back` gets the focus when it is closed with Esc. */
  open(title: string, resolve: () => DocEntry[], at: { left: number; top: number; right: number; bottom: number }, back?: HTMLElement | null): HTMLElement | null {
    this.close();
    const doc = this.doc;
    const shown = resolve();
    if (!shown.length) return null;
    const ret = back || (doc.activeElement as HTMLElement | null);
    const items = shown.map((e, i) => {
      const b = el(doc, 'button', { type: 'button', role: 'menuitem', class: 'doc-menu-item', title: e.href, 'data-doc-i': String(i) }, [
        el(doc, 'span', { class: 'doc-menu-name' }, [docLabel(e.raw)]),
        el(doc, 'span', { class: 'doc-menu-ext', 'aria-hidden': 'true' }, [' ↗']),
      ]);
      b.addEventListener('click', () => {
        const now = resolve()[i];
        this.close();
        if (ret && ret.isConnected && typeof ret.focus === 'function') ret.focus();
        if (now && now.href === shown[i].href) this.openLink(now.href);
      });
      return b;
    });
    const head = el(doc, 'div', { class: 'doc-menu-title', 'aria-hidden': 'true' }, [title]);
    const box = el(doc, 'div', { class: 'doc-menu', role: 'menu', 'aria-label': `${title}: ${shown.length} links` }, [head, ...items]);
    doc.body.appendChild(box);
    const w = doc.defaultView;
    const vw = w ? w.innerWidth : 1000;
    const vh = w ? w.innerHeight : 800;
    const r = box.getBoundingClientRect();
    // below the opener, else above it; inside the window
    const below = at.bottom + 4 + r.height <= vh - 8;
    box.style.left = Math.max(8, Math.min(vw - r.width - 8, at.left)) + 'px';
    box.style.top = Math.max(8, below ? at.bottom + 4 : at.top - 4 - r.height) + 'px';
    box.addEventListener('keydown', (e) => {
      const i = items.indexOf(doc.activeElement as HTMLButtonElement);
      let to = -1;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.close();
        if (ret && ret.isConnected && typeof ret.focus === 'function') ret.focus();
        return;
      }
      if (e.key === 'ArrowDown') to = (i + 1) % items.length;
      else if (e.key === 'ArrowUp') to = (i + items.length - 1) % items.length;
      else if (e.key === 'Home') to = 0;
      else if (e.key === 'End') to = items.length - 1;
      else if (e.key === 'Tab') this.close();
      if (to >= 0) {
        e.preventDefault();
        e.stopPropagation();
        items[to].focus();
      }
    });
    const outside = (e: Event): void => {
      if (!box.contains(e.target as Node)) this.close();
    };
    if (w) w.setTimeout(() => this.box === box && doc.addEventListener('pointerdown', outside, true), 0);
    this.outside = outside;
    this.box = box;
    items[0].focus();
    return box;
  }

  close(): void {
    const b = this.box;
    if (!b) return;
    this.box = null;
    if (this.outside) this.doc.removeEventListener('pointerdown', this.outside, true);
    this.outside = null;
    if (b.parentNode) b.parentNode.removeChild(b);
  }
}

let suggestUid = 0;

/**
 * Suggestions for an empty documentation link field: when it is focused or
 * clicked while empty (or Arrow Down), a list under it offers the links
 * already in the model (`offer`: deduplicated, most used first, bounded),
 * filtered as the person types. An ARIA 1.2 combobox: the field keeps the
 * focus, Arrow keys move the active option, Enter or a click chooses it
 * (the field gets the link and is committed like a typed one), Esc closes
 * the list. Each option shows the short name (docLabel), with the full URL
 * (`titleOf`) as its title. A custom list rather than a <datalist>:
 * Firefox opens a datalist only on a second click or Arrow Down, and neither
 * browser shows a short name beside the value it fills in.
 */
export function attachDocSuggest(input: HTMLInputElement, offer: (filter: string) => DocSuggestion[], titleOf: (raw: string) => string): void {
  const doc = input.ownerDocument;
  const id = 'doc-sug-' + ++suggestUid;
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('aria-controls', id);
  let list: HTMLElement | null = null;
  let items: DocSuggestion[] = [];
  let options: HTMLElement[] = [];
  let active = -1;
  let armed = false;
  const close = (): void => {
    if (list && list.parentNode) list.parentNode.removeChild(list);
    list = null;
    options = [];
    active = -1;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  };
  const mark = (k: number): void => {
    active = k;
    options.forEach((o, j) => o.setAttribute('aria-selected', j === k ? 'true' : 'false'));
    if (k >= 0) {
      input.setAttribute('aria-activedescendant', options[k].id);
      if (typeof options[k].scrollIntoView === 'function') options[k].scrollIntoView({ block: 'nearest' });
    } else input.removeAttribute('aria-activedescendant');
  };
  const choose = (k: number): void => {
    const it = items[k];
    close();
    armed = false;
    if (!it) return;
    input.value = it.raw;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const render = (): void => {
    items = offer(input.value);
    if (!items.length) {
      close();
      return;
    }
    const was = list;
    list = el(doc, 'ul', { id, class: 'doc-suggest', role: 'listbox', 'aria-label': 'Links already in the model' });
    options = items.map((it, k) => {
      const o = el(doc, 'li', { id: `${id}-${k}`, role: 'option', class: 'doc-sug', 'aria-selected': 'false', title: titleOf(it.raw) }, [el(doc, 'span', { class: 'doc-sug-name' }, [it.label]), it.uses > 1 ? el(doc, 'span', { class: 'doc-sug-uses' }, [` · ${it.uses}×`]) : null]);
      o.addEventListener('click', () => choose(k));
      return o;
    });
    for (const o of options) list.appendChild(o);
    // a press on the list keeps the focus in the field (no blur, so the list stays until a choice)
    list.addEventListener('pointerdown', (e) => e.preventDefault());
    list.addEventListener('mousedown', (e) => e.preventDefault());
    const row = input.parentElement && input.parentElement.classList.contains('doc-row') ? input.parentElement : input;
    if (was && was.parentNode) was.parentNode.replaceChild(list, was);
    else if (row.parentNode) row.parentNode.insertBefore(list, row.nextSibling);
    input.setAttribute('aria-expanded', 'true');
    active = -1;
    input.removeAttribute('aria-activedescendant');
  };
  const arm = (): void => {
    if (input.value.trim() !== '' || list) return;
    armed = true;
    render();
  };
  input.addEventListener('focus', arm);
  input.addEventListener('click', arm);
  input.addEventListener('input', () => {
    if (armed) render();
  });
  input.addEventListener('blur', () => {
    close();
    armed = false;
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!list) {
        if (input.value.trim() !== '') return;
        armed = true;
        render();
        if (!list) return;
      }
      e.preventDefault();
      const n = options.length;
      mark(e.key === 'ArrowDown' ? (active + 1) % n : (active + n - 1) % n);
    } else if (e.key === 'Enter' && list && active >= 0) {
      e.preventDefault();
      e.stopPropagation();
      choose(active);
    } else if (e.key === 'Escape' && list) {
      e.preventDefault();
      e.stopPropagation();
      close();
      armed = false;
    }
  });
}
