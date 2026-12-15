/**
 * Documentation links (`doc:` on a device, cable, network, group, relation
 * or interconnect; `doc_base:` at the top of the model): one hyperlink or a
 * list of them per object, drawn as a small link icon in the diagram that
 * opens the link, or a menu of them when there are several.
 *
 * A model file is untrusted input, so a link is only ever an http:, https:
 * or file: URL. This module is the single definition of what is allowed:
 * validation reports anything else, and the diagram, the inspector and the
 * SVG export check again before a URL is used (docHref), so no other scheme
 * (javascript:, data:, blob:, mailto: …) can ever be opened or written out.
 */

import type { Model } from './types';

/** the schemes a documentation link may use */
export const DOC_SCHEMES: ReadonlyArray<string> = ['http:', 'https:', 'file:'];

/** the longest accepted link or base, in characters */
export const MAX_DOC_URL = 2048;

/** the most documentation links one object may have (the rest are an error and left out) */
export const MAX_DOCS = 20;

/** a base that only resolves relative links during validation (never shown or opened) */
const PROBE_BASE = 'file:///netatlas-doc-base/';

/**
 * Control characters (C0, DEL, C1) and invisible formatting characters
 * (zero-width, bidirectional overrides and isolates, the byte order mark):
 * never part of a link. The URL parser would silently drop some of them,
 * and the others can make a link read as something it is not
 * ("…\u202efdp.exe" shows as "…exe.pdf").
 */
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/;
const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const WINDOWS_PATH = /^[a-z]:[\\/]/i;
const UNC_PATH = /^\\\\/;

/** Does the link name its scheme (absolute), as opposed to a path resolved against a base? */
export function isAbsoluteDoc(raw: string): boolean {
  return HAS_SCHEME.test(raw) && !WINDOWS_PATH.test(raw);
}

/** What is wrong with a link as written (null: it is a valid http:, https: or file: link, absolute or relative). */
export function docUrlProblem(raw: string): string | null {
  if (!raw.trim()) return 'is empty';
  if (raw.length > MAX_DOC_URL) return `is ${raw.length} characters long; the limit is ${MAX_DOC_URL}`;
  if (CONTROL.test(raw)) return 'contains a control or invisible formatting character (e.g. a tab, a line break or a right-to-left mark)';
  if (WINDOWS_PATH.test(raw)) return `is a Windows path: write it as a file: URL ("file:///${raw.replace(/\\/g, '/')}")`;
  if (UNC_PATH.test(raw)) return `is a Windows network path: write it as a file: URL ("file:${raw.replace(/\\/g, '/')}")`;
  let u: URL;
  try {
    u = new URL(raw.trim(), PROBE_BASE);
  } catch (e) {
    return 'is not a valid URL';
  }
  if (DOC_SCHEMES.indexOf(u.protocol) < 0) return `uses "${u.protocol}": only http:, https: and file: links are allowed`;
  return null;
}

/** What is wrong with a `doc_base` (null: valid): an absolute http:, https: or file: URL without a query or fragment. */
export function docBaseProblem(raw: string): string | null {
  const p = docUrlProblem(raw);
  if (p) return p;
  if (!isAbsoluteDoc(raw.trim())) return 'must be an absolute URL (starting with http:, https: or file:)';
  const u = new URL(raw.trim());
  if (u.search || u.hash) return 'may not have a query (?…) or a fragment (#…)';
  return null;
}

/**
 * Whether an absolute link is a `file:` URL on another machine
 * (`file://server/share/…`). A PDF viewer or the operating system may open a
 * network connection to that host on a click and send the user's
 * credentials, so the PDF prints such a link and doesn't make it clickable.
 */
export function isRemoteFile(href: string): boolean {
  try {
    const u = new URL(href);
    return u.protocol === 'file:' && u.host !== '';
  } catch {
    return false;
  }
}

/** A valid base as a folder: it always ends with "/", so "x.pdf" resolves inside it, not beside it. */
export function normalizeDocBase(raw: string): string {
  const u = new URL(raw.trim());
  if (!/\/$/.test(u.pathname)) u.pathname += '/';
  return u.href;
}

/**
 * The link as the diagram uses it: an absolute link as written, a relative
 * one resolved against `base` (the model's `doc_base`); without a base, a
 * relative link stays relative (the page resolves it against its own
 * address when it is opened). Null for anything that is not a valid,
 * allowed link: such a link is never drawn, opened or exported.
 */
export function docHref(raw: string | undefined, base?: string): string | null {
  if (raw === undefined || docUrlProblem(raw)) return null;
  const s = raw.trim();
  if (isAbsoluteDoc(s) || !base) return s;
  if (docBaseProblem(base)) return null;
  const href = new URL(s, normalizeDocBase(base)).href;
  return docUrlProblem(href) ? null : href;
}

/**
 * A link as every exported file writes it (SVG, draw.io, the documents): a relative link as it is (it
 * stays relative, to where the file is kept), an absolute one as the parsed URL (`new URL(href).href`),
 * never the model's text, because viewers parse `\`, user info and non-ASCII hosts differently from
 * browsers. Null when an absolute link cannot be parsed. `href` is one `docHref` returned.
 */
export function docExportHref(href: string): string | null {
  if (!isAbsoluteDoc(href)) return href;
  try {
    return new URL(href).href;
  } catch {
    return null;
  }
}

/**
 * The absolute URL that is opened for a link of the diagram, resolved
 * against the page's address (`pageBase`); null when it is not an allowed
 * http:, https: or file: URL. The last check before anything is opened.
 */
export function docOpenUrl(href: string, pageBase: string): string | null {
  if (docUrlProblem(href)) return null;
  let u: URL;
  try {
    u = new URL(href.trim(), pageBase);
  } catch (e) {
    return null;
  }
  return DOC_SCHEMES.indexOf(u.protocol) >= 0 ? u.href : null;
}

/**
 * A short name for a link, for a menu or a list of suggestions (the full
 * URL goes in its title, which a keyboard user never sees). A link that
 * names a host (http:, https:, file://host/…, //host/…) always shows it:
 * "host › last part" ("wiki.example › bgp", "attacker.example › core1.pdf"),
 * or the host alone; a long host keeps its end ("…cdn.vendor.example"), so
 * the name of the site is never hidden. A relative link or a file:/// path
 * shows its last part ("r2.txt"), else the link as written. Decoded for
 * reading ("r1%20notes.pdf" → "r1 notes.pdf"); never longer than `max`.
 */
export function docLabel(raw: string, max = 48): string {
  const s = raw.trim();
  let host = '';
  let parts: string[] = [];
  try {
    // PROBE_BASE has no host, so u.host is non-empty only for a link that
    // names one itself (as the browser parses it: also "//h", "/\\h", "https:h")
    const u = new URL(s, PROBE_BASE);
    host = u.host;
    parts = u.pathname.split('/').filter((x) => x);
  } catch (e) {
    parts = s.split('/').filter((x) => x);
  }
  const last = parts.length ? safeDecode(parts[parts.length - 1]) : '';
  if (!host) return cutEnd(last || s, max);
  const h = shortHost(host, Math.min(DOC_LABEL_HOST, max - 2), max - 5);
  return last ? h + ' › ' + cutEnd(last, Math.max(1, max - h.length - 3)) : h;
}

/** the most characters of the host a label shows */
const DOC_LABEL_HOST = 28;

function cutEnd(x: string, max: number): string {
  return x.length > max ? x.slice(0, max - 1) + '…' : x;
}

/**
 * A host shortened from the left, where its end, the registrable name, stays:
 * whole labels from the right while they fit in `max` characters
 * ("…a.b.vendor.example"), at least the last two even when they alone are
 * longer, and only those cut by characters, past `hard`.
 */
function shortHost(host: string, max: number, hard: number): string {
  if (host.length <= max) return host;
  const labels = host.split('.');
  let out = labels.length > 1 ? labels[labels.length - 2] + '.' + labels[labels.length - 1] : host;
  for (let i = labels.length - 3; i >= 0 && out.length + labels[i].length + 2 <= max; i--) out = labels[i] + '.' + out;
  if (out === host) return host.length <= hard ? host : '…' + host.slice(host.length - (hard - 1));
  return '…' + (out.length + 1 > hard ? out.slice(out.length - (hard - 1)) : out);
}

function safeDecode(x: string): string {
  try {
    const d = decodeURIComponent(x);
    return CONTROL.test(d) ? x : d;
  } catch (e) {
    return x;
  }
}

/** One suggestion for an empty link field: the link as written in the model, its short name and how many objects use it. */
export interface DocSuggestion {
  raw: string;
  label: string;
  uses: number;
}

/**
 * The links already in the model, as suggestions for a new one: each once,
 * the most used first, then alphabetically; only valid links (the model's
 * lists hold only those); at most `limit`, after keeping those whose link or
 * short name contains `filter` (case-insensitive). `skip`: links not to offer
 * (those the object has already).
 */
export function docSuggestions(lists: ReadonlyArray<ReadonlyArray<string> | undefined>, filter = '', limit = 12, skip: ReadonlyArray<string> = []): DocSuggestion[] {
  const uses = new Map<string, number>();
  for (const l of lists) for (const raw of l || []) if (!docUrlProblem(raw)) uses.set(raw, (uses.get(raw) || 0) + 1);
  const f = filter.trim().toLowerCase();
  const out: DocSuggestion[] = [];
  uses.forEach((n, raw) => {
    if (skip.indexOf(raw) >= 0) return;
    const label = docLabel(raw);
    if (f && raw.toLowerCase().indexOf(f) < 0 && label.toLowerCase().indexOf(f) < 0) return;
    out.push({ raw, label, uses: n });
  });
  out.sort((a, b) => b.uses - a.uses || (a.raw < b.raw ? -1 : a.raw > b.raw ? 1 : 0));
  return out.slice(0, limit);
}

/** Every object's documentation links (as written), for docSuggestions. */
export function docListsOf(model: Model): Array<ReadonlyArray<string> | undefined> {
  const out: Array<ReadonlyArray<string> | undefined> = [];
  for (const list of [model.devices, model.links, model.networks, model.groups, model.relations, model.interconnects] as Array<Array<{ doc?: string[] }>>) for (const o of list) out.push(o.doc);
  return out;
}
