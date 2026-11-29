/**
 * Documentation links (`doc:` on a device, cable, network, group, relation
 * or interconnect; `doc_base:` at the top of the model): one hyperlink per
 * object, drawn as a small link icon in the diagram that opens it.
 *
 * A model file is untrusted input, so a link is only ever an http:, https:
 * or file: URL. This module is the single definition of what is allowed:
 * validation reports anything else, and the diagram, the inspector and the
 * SVG export check again before a URL is used (docHref), so no other scheme
 * (javascript:, data:, blob:, mailto: …) can ever be opened or written out.
 */

/** the schemes a documentation link may use */
export const DOC_SCHEMES: ReadonlyArray<string> = ['http:', 'https:', 'file:'];

/** the longest accepted link or base, in characters */
export const MAX_DOC_URL = 2048;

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
