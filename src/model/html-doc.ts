/**
 * Standalone HTML documents built from escaped parts: the design report and
 * the cable and port plan. One file, readable and printable without
 * NetAtlas, that loads nothing and runs nothing:
 *
 *  - a Content-Security-Policy `<meta>` that allows inline styles and data:
 *    images only (no script, no fetch, no frame, no form, no base);
 *  - inline CSS for screen and print: page breaks between sections, table
 *    headers repeated on every printed page, a landscape page for wide tables;
 *  - a table of contents with in-page anchors.
 *
 * Model text is untrusted. The only way to put text into a document is as
 * text (`text`, or a plain string where an `Inline` is taken): it is
 * HTML-escaped, line breaks (CR, LF, CRLF) become `<br>`, and every invisible or reordering character (C0/C1 controls,
 * zero-width characters, bidirectional overrides and isolates, line and
 * paragraph separators, the byte order mark) is shown as a visible `⟨U+XXXX⟩`
 * mark, so a hostile label can neither hide text nor make "port 2" print as
 * "port 3". Text with right-to-left letters is isolated (`<bdi>`), so it can't
 * reorder the text around it. Markup comes only from this module's builders;
 * tag and attribute names are fixed here, ids must be plain slugs, and the
 * only links are documentation links that `docHref` (model/doc-link.ts)
 * accepts and that are absolute. An image is a `data:image/svg+xml` or
 * `data:image/png` URI built here from its bytes, so a browser shows it as
 * a picture: an SVG inside `<img>` runs no script and loads nothing.
 *
 * Deterministic: the same parts give the same bytes (no time, no random
 * ids). DOM-free, so node tests use it directly.
 */
import { base64 } from './base64';
import { docHref, isAbsoluteDoc } from './doc-link';

// ------------------------------------------------------------------ fragments

/** A piece of HTML built by this module (never from a caller's string). */
export class Html {
  /** @internal use the builders below */
  constructor(readonly html: string, brand: typeof BRAND) {
    if (brand !== BRAND) throw new Error('Html is built only by model/html-doc.ts');
  }
}
const BRAND = Symbol('html-doc');
const mk = (html: string): Html => new Html(html, BRAND);

/** What a builder takes as content: a string (escaped as text), a number (written as it is), a fragment, or a list of them. */
export type Inline = string | number | Html | null | undefined | ReadonlyArray<Inline>;

/** The text an empty value shows: never blank, never read as success. */
export const NONE = '—';

/**
 * Invisible or reordering characters, shown as a visible mark: Unicode's
 * default-ignorable code points and the controls. C0 controls but tab and
 * line feed, DEL, C1 controls, the soft hyphen, the combining grapheme
 * joiner, the Arabic letter mark, the Hangul fillers (U+115F, U+1160,
 * U+3164, U+FFA0), Khmer inherent vowels (U+17B4, U+17B5), Mongolian
 * variation selectors and vowel separator (U+180B–U+180F), zero-width and
 * direction marks (U+200B–U+200F), line and paragraph separators,
 * bidirectional embeddings and overrides (U+202A–U+202E), word joiner,
 * invisible operators, isolates and deprecated format characters
 * (U+2060–U+206F), variation selectors (U+FE00–U+FE0F, U+E0100–U+E01EF),
 * the byte order mark, interlinear annotation marks (U+FFF9–U+FFFB),
 * shorthand format controls (U+1BCA0–U+1BCA3), musical format characters
 * (U+1D173–U+1D17A), tag characters and the rest of plane 14's ignorables
 * (U+E0000–U+E0FFF), and a lone surrogate. Tag characters can hide ASCII
 * text ("ASCII smuggling"); the others hide or reorder what is shown.
 */
const INVISIBLE = /[\u{0}-\u{8}\u{B}-\u{1F}\u{7F}-\u{9F}\u{AD}\u{34F}\u{61C}\u{115F}-\u{1160}\u{17B4}-\u{17B5}\u{180B}-\u{180F}\u{200B}-\u{200F}\u{2028}-\u{202E}\u{2060}-\u{206F}\u{3164}\u{FE00}-\u{FE0F}\u{FEFF}\u{FFA0}\u{FFF9}-\u{FFFB}\u{1BCA0}-\u{1BCA3}\u{1D173}-\u{1D17A}\u{E0000}-\u{E0FFF}\u{D800}-\u{DFFF}]/gu;
/** letters written right to left (Hebrew, Arabic, Syriac, Thaana, N'Ko …, their presentation forms) */
const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]|\ud802[\udc00-\udfff]|\ud803[\udc00-\ude7f]|\ud83a[\udc00-\udfff]|\ud83b[\udc00-\udeff]/;

/** The visible mark of an invisible character: "⟨U+202E⟩". */
function mark(ch: string): string {
  return '⟨U+' + (ch.codePointAt(0) as number).toString(16).toUpperCase().padStart(4, '0') + '⟩';
}

/**
 * Text with every invisible or reordering character (see INVISIBLE)
 * replaced by its visible mark "⟨U+XXXX⟩", as the documents show it: for
 * text outside HTML (a CSV cell, a label), so it reads the same as in the
 * printed document. Line breaks (CR, LF) and tabs are kept. Not escaped.
 */
export function markInvisible(s: string): string {
  INVISIBLE.lastIndex = 0;
  return s.replace(INVISIBLE, (ch) => (ch === '\r' ? ch : mark(ch)));
}

/** `s` escaped for HTML text and attribute values (`&`, `<`, `>`, `"`, `'`). Nothing else changed. */
export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** Untrusted text as HTML: escaped, invisible characters shown as `⟨U+XXXX⟩`, a tab as a space, line breaks kept (`<br>`), right-to-left text isolated. */
export function text(raw: string): Html {
  const s = raw.replace(/\r\n?/g, '\n');
  let out = '';
  let last = 0;
  INVISIBLE.lastIndex = 0;
  for (let m = INVISIBLE.exec(s); m; m = INVISIBLE.exec(s)) {
    out += escapeHtml(s.slice(last, m.index)) + '<span class="ctl">' + mark(m[0]) + '</span>';
    last = m.index + m[0].length;
  }
  out += escapeHtml(s.slice(last));
  out = out.replace(/\t/g, ' ').replace(/\n/g, '<br>');
  // right-to-left letters, not the marks of invisible characters (an Arabic letter mark is marked, not a letter)
  return mk(RTL.test(s.replace(INVISIBLE, '')) ? '<bdi>' + out + '</bdi>' : out);
}

/** Untrusted text for an attribute value or `<title>`: invisible characters shown as `⟨U+XXXX⟩`, line breaks and tabs as spaces, escaped. No markup. */
export function plainText(raw: string): string {
  return escapeHtml(markInvisible(raw.replace(/\r\n?/g, '\n')).replace(/[\t\n\r]/g, ' '));
}

/** Inline content as HTML: strings as text, numbers as written, fragments as built, lists joined; null, undefined and '' are empty. */
export function inline(c: Inline): string {
  if (c === null || c === undefined) return '';
  if (c instanceof Html) return c.html;
  if (typeof c === 'number') return Number.isFinite(c) ? String(c) : escapeHtml(String(c));
  if (typeof c === 'string') return text(c).html;
  let s = '';
  for (const x of c) s += inline(x);
  return s;
}

/** Content, or the "—" for nothing (null, undefined, '', an empty list). */
export function orNone(c: Inline): Html {
  const s = inline(c);
  return mk(s ? s : '<span class="none">' + NONE + '</span>');
}

/** Items joined by a separator (text), empty items left out. */
export function join(items: ReadonlyArray<Inline>, sep: Inline = ', '): Html {
  const parts = items.map(inline).filter((s) => s !== '');
  return mk(parts.join(inline(sep)));
}

/** the class names a builder accepts: letters, digits and hyphens */
const CLASS_RE = /^[a-z][a-z0-9-]*( [a-z][a-z0-9-]*)*$/;
/** an id or anchor: a slug */
const ID_RE = /^[a-z][a-z0-9-]*$/;

function cls(c: string | undefined): string {
  if (c === undefined || c === '') return '';
  if (!CLASS_RE.test(c)) throw new Error(`html-doc: bad class "${c}"`);
  return ` class="${c}"`;
}

function checkId(id: string): string {
  if (!ID_RE.test(id)) throw new Error(`html-doc: bad id "${id}"`);
  return id;
}

/** A slug for an id from any text (lowercase letters, digits, hyphens, starting with `prefix`), for anchors made from model ids. Not unique by itself: number them when two can collide. */
export function slug(prefix: string, s: string): string {
  checkId(prefix);
  const t = s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return t ? prefix + '-' + t : prefix;
}

/** Inline elements: emphasis, code, small and marked text. */
export const strong = (c: Inline): Html => mk('<strong>' + inline(c) + '</strong>');
export const em = (c: Inline): Html => mk('<em>' + inline(c) + '</em>');
export const code = (c: Inline): Html => mk('<code>' + inline(c) + '</code>');
export const small = (c: Inline): Html => mk('<small>' + inline(c) + '</small>');
/** A span with a class from this document's style sheet ("ok", "warn", "bad", "muted", "tag", "nowrap", or a caller's own `css` class). */
export const span = (className: string, c: Inline): Html => mk('<span' + cls(className) + '>' + inline(c) + '</span>');
/** A line break. */
export const br = (): Html => mk('<br>');

/** A link to an anchor in this document. */
export function ref(id: string, c: Inline): Html {
  return mk('<a href="#' + checkId(id) + '">' + inline(c) + '</a>');
}

/**
 * A documentation link from the model: an `<a>` (opening in a new tab,
 * without referrer) only when `docHref` accepts it and it is absolute (an
 * http:, https: or file: URL); otherwise, e.g. a relative link without a
 * `doc_base`, the link as text, which is never a link. The text shown is
 * `label` or the URL.
 */
export function docLink(raw: string, base?: string, label?: Inline): Html {
  const href = docHref(raw, base);
  const shown = label === undefined || label === null || label === '' ? raw : label;
  if (!href || !isAbsoluteDoc(href)) return span('muted', shown);
  return mk('<a href="' + escapeHtml(href) + '" rel="noopener noreferrer" target="_blank">' + inline(shown) + '</a>');
}

/** A paragraph. */
export const para = (c: Inline, className?: string): Html => mk('<p' + cls(className) + '>' + inline(c) + '</p>');
/** A note: a boxed paragraph for what a reader must know (what is unknown, what a result means). */
export const note = (c: Inline): Html => mk('<p class="note">' + inline(c) + '</p>');
/** A heading inside a section (h3; level 4 for one below that). */
export function heading(c: Inline, level: 3 | 4 = 3, id?: string): Html {
  return mk(`<h${level}${id ? ' id="' + checkId(id) + '"' : ''}>` + inline(c) + `</h${level}>`);
}
/** A bulleted list; an empty one is "—". */
export function list(items: ReadonlyArray<Inline>, className?: string): Html {
  if (!items.length) return para(NONE, 'none');
  return mk('<ul' + cls(className) + '>' + items.map((i) => '<li>' + inline(i) + '</li>').join('') + '</ul>');
}
/** Label–value pairs (a definition list); an empty value shows "—". */
export function pairs(rows: ReadonlyArray<readonly [Inline, Inline]>, className?: string): Html {
  return mk('<dl' + cls(className ? 'pairs ' + className : 'pairs') + '>' + rows.map(([k, v]) => '<dt>' + inline(k) + '</dt><dd>' + orNone(v).html + '</dd>').join('') + '</dl>');
}
/** Fragments one after another. */
export function block(parts: ReadonlyArray<Html | null | undefined | false>): Html {
  return mk(parts.map((p) => (p ? p.html : '')).join('\n'));
}

// ------------------------------------------------------------------ tables

/** A table column. */
export interface Column {
  /** heading (text) */
  label: Inline;
  /** a number column: right-aligned */
  numeric?: boolean;
  /** never wrapped (ids, ports, addresses) */
  nowrap?: boolean;
  /** an empty column to fill in on paper (a test plan's Result, Date, Signature) */
  blank?: boolean;
}

/** A table. A cell that is empty shows "—" (a `blank` column's cells stay empty, for writing in). */
export interface TableSpec {
  columns: ReadonlyArray<Column | string>;
  rows: ReadonlyArray<ReadonlyArray<Inline>>;
  /** a caption above the table (text) */
  caption?: Inline;
  /** the text when there are no rows (a paragraph instead of an empty table) */
  empty?: Inline;
  /** a class for the table, e.g. "compact" (smaller text) */
  className?: string;
}

/** A table: its header repeats on every printed page, a row is not split across pages. */
export function table(t: TableSpec): Html {
  if (!t.rows.length) return para(t.empty === undefined ? NONE : t.empty, 'none');
  const cols = t.columns.map((c): Column => (typeof c === 'string' ? { label: c } : c));
  const tdClass = (c: Column): string => {
    const k = [c.numeric ? 'num' : '', c.nowrap ? 'nowrap' : '', c.blank ? 'blank' : ''].filter((x) => x).join(' ');
    return k ? ' class="' + k + '"' : '';
  };
  const head = '<thead><tr>' + cols.map((c) => '<th' + tdClass(c) + '>' + inline(c.label) + '</th>').join('') + '</tr></thead>';
  const body = t.rows
    .map((r) => {
      if (r.length > cols.length) throw new Error('html-doc: a row has more cells than the table has columns');
      return '<tr>' + cols.map((c, i) => '<td' + tdClass(c) + '>' + (c.blank ? inline(r[i]) : orNone(r[i]).html) + '</td>').join('') + '</tr>';
    })
    .join('\n');
  const cap = t.caption === undefined || t.caption === null || t.caption === '' ? '' : '<caption>' + inline(t.caption) + '</caption>';
  return mk('<table' + cls(t.className) + '>' + cap + head + '<tbody>\n' + body + '\n</tbody></table>');
}

// ------------------------------------------------------------------ images

/**
 * A picture from SVG text (a diagram as the SVG export writes it), as an
 * `<img>` with a data: URI: the browser shows it as an image, which runs no
 * script and loads nothing, whatever the SVG holds. `alt` is text.
 */
export function svgImage(svg: string, alt: string, width?: number, height?: number): Html {
  const size = width && height && Number.isFinite(width) && Number.isFinite(height) ? ` width="${Math.round(width)}" height="${Math.round(height)}"` : '';
  return mk(`<img class="diagram" src="data:image/svg+xml;base64,${base64(svg)}" alt="${plainText(alt)}"${size}>`);
}

/** A figure: a picture with a caption (text). */
export function figure(img: Html, caption?: Inline): Html {
  const cap = caption === undefined || caption === null || caption === '' ? '' : '<figcaption>' + inline(caption) + '</figcaption>';
  return mk('<figure>' + img.html + cap + '</figure>');
}

// ------------------------------------------------------------------ the document

/** A section: an `h2` in the table of contents, starting on a new printed page. */
export interface DocSection {
  /** anchor (a slug, unique in the document) */
  id: string;
  /** heading (text) */
  title: string;
  /** its content */
  body: Html | ReadonlyArray<Html | null | undefined | false>;
  /** printed on landscape pages (wide tables) */
  landscape?: boolean;
  /** subsections (`h3`, listed in the table of contents under this one) */
  parts?: ReadonlyArray<DocPart>;
}

/** A subsection. */
export interface DocPart {
  id: string;
  title: string;
  body: Html | ReadonlyArray<Html | null | undefined | false>;
}

/** A whole document. */
export interface DocSpec {
  /** the document's title (text; also the window title) */
  title: string;
  /** a line under the title (text), e.g. the kind of document */
  subtitle?: string;
  /** the cover's facts: label–value pairs (model title, versions, format …) */
  meta?: ReadonlyArray<readonly [Inline, Inline]>;
  /** content between the cover's facts and the table of contents (a summary) */
  intro?: Html | ReadonlyArray<Html | null | undefined | false>;
  sections: ReadonlyArray<DocSection>;
  /** extra CSS rules (built-in text, never model text) */
  css?: string;
  /** the document's language (default "en") */
  lang?: string;
}

/** The Content-Security-Policy of every document: inline styles and data: images, nothing else. */
export const DOC_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'";

/** The built-in style sheet: screen and print. */
export const DOC_CSS = `
:root{color-scheme:light}
*{box-sizing:border-box}
body{font:10.5pt/1.45 system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;color:#1b1f24;background:#fff;margin:0 auto;max-width:1200px;padding:24px 32px}
h1{font-size:22pt;margin:0 0 4px}
h2{font-size:15pt;margin:28px 0 8px;padding-bottom:4px;border-bottom:2px solid #2f5d8a;color:#163a5c}
h3{font-size:12pt;margin:18px 0 6px;color:#163a5c}
h4{font-size:10.5pt;margin:12px 0 4px}
p{margin:6px 0}
.subtitle{font-size:12pt;color:#4a5563;margin:0 0 14px}
.note{border-left:4px solid #8aa4bf;background:#f3f6f9;padding:6px 10px}
.none{color:#5d6673}
.muted{color:#5d6673}
.ok{color:#17663a;font-weight:600}
.warn{color:#8a5a00;font-weight:600}
.bad{color:#a4161a;font-weight:600}
.tag{display:inline-block;border:1px solid #b8c2cc;border-radius:3px;padding:0 4px;font-size:9pt}
.ctl{color:#a4161a;font-family:ui-monospace,Menlo,Consolas,monospace;font-size:85%;border:1px dotted #a4161a;padding:0 1px}
.nowrap{white-space:nowrap}
code{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:92%}
a{color:#1d4f91}
table{border-collapse:collapse;width:100%;margin:6px 0 14px;font-size:9.5pt}
table.compact{font-size:8.5pt}
caption{text-align:left;font-weight:600;padding:4px 0}
th,td{border:1px solid #c9d1d9;padding:3px 6px;text-align:left;vertical-align:top;overflow-wrap:anywhere}
th{background:#e9eef3;overflow-wrap:normal;hyphens:auto}
td.num,th.num{text-align:right;font-variant-numeric:tabular-nums}
td.blank{min-width:6em}
thead{display:table-header-group}
tr{break-inside:avoid}
dl.pairs{display:grid;grid-template-columns:max-content 1fr;gap:2px 14px;margin:6px 0 12px}
dl.pairs dt{font-weight:600;color:#3b4552}
dl.pairs dd{margin:0}
nav.toc ol{margin:4px 0;padding-left:22px}
nav.toc li{margin:1px 0}
figure{margin:8px 0 16px;break-inside:avoid}
figure img.diagram{max-width:100%;height:auto;border:1px solid #d5dbe1}
figcaption{font-size:9pt;color:#4a5563;margin-top:4px}
section.sec{margin-top:8px}
@page{margin:14mm 12mm}
@page wide{size:landscape}
@media print{
  body{max-width:none;padding:0;font-size:9.5pt}
  section.sec{break-before:page}
  section.landscape{page:wide}
  h2,h3,h4{break-after:avoid}
  a{color:inherit;text-decoration:none}
  figure img.diagram{max-height:180mm;border:none}
  nav.toc a::after{content:""}
}
`;

function body(b: Html | ReadonlyArray<Html | null | undefined | false>): string {
  return b instanceof Html ? b.html : block(b).html;
}

/** The whole document as one HTML file (UTF-8). Throws on a repeated id. */
export function htmlDocument(d: DocSpec): string {
  const ids = new Set<string>();
  const unique = (id: string): string => {
    checkId(id);
    if (ids.has(id)) throw new Error(`html-doc: the id "${id}" is used twice`);
    ids.add(id);
    return id;
  };
  ids.add('top');
  ids.add('contents');
  const toc =
    '<nav class="toc" id="contents"><h2>Contents</h2><ol>' +
    d.sections
      .map(
        (s) =>
          '<li><a href="#' +
          checkId(s.id) +
          '">' +
          text(s.title).html +
          '</a>' +
          (s.parts && s.parts.length ? '<ol>' + s.parts.map((p) => '<li><a href="#' + checkId(p.id) + '">' + text(p.title).html + '</a></li>').join('') + '</ol>' : '') +
          '</li>',
      )
      .join('\n') +
    '</ol></nav>';
  const sections = d.sections
    .map((s) => {
      const head = '<section class="sec' + (s.landscape ? ' landscape' : '') + '" id="' + unique(s.id) + '">\n<h2>' + text(s.title).html + '</h2>\n' + body(s.body);
      const parts = (s.parts || []).map((p) => '\n<section class="part" id="' + unique(p.id) + '">\n<h3>' + text(p.title).html + '</h3>\n' + body(p.body) + '\n</section>').join('');
      return head + parts + '\n</section>';
    })
    .join('\n');
  const lang = d.lang && /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(d.lang) ? d.lang : 'en';
  return (
    '<!doctype html>\n' +
    `<html lang="${lang}">\n<head>\n<meta charset="utf-8">\n` +
    `<meta http-equiv="Content-Security-Policy" content="${DOC_CSP}">\n` +
    '<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
    '<meta name="referrer" content="no-referrer">\n' +
    '<title>' +
    plainText(d.title) +
    '</title>\n<style>' +
    DOC_CSS +
    (d.css ? safeCss(d.css) : '') +
    '</style>\n</head>\n<body>\n<header id="top">\n<h1>' +
    text(d.title).html +
    '</h1>\n' +
    (d.subtitle ? '<p class="subtitle">' + text(d.subtitle).html + '</p>\n' : '') +
    (d.meta && d.meta.length ? pairs(d.meta, 'meta').html + '\n' : '') +
    (d.intro ? body(d.intro) + '\n' : '') +
    '</header>\n' +
    toc +
    '\n' +
    sections +
    '\n</body>\n</html>\n'
  );
}

/** Extra CSS is the caller's own text, never model text: it may not close the style element or load anything. */
function safeCss(css: string): string {
  if (/<|@import|url\s*\(/i.test(css)) throw new Error('html-doc: extra CSS may not contain "<", an at-rule that loads a style sheet, or url()');
  return css;
}
