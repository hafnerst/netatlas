/**
 * The document tree: one source for the standalone documents (the design
 * report, the cable and port plan) and two writers over it, HTML
 * (model/html-doc.ts) and PDF (model/pdf-*.ts).
 *
 * A document is built only with the builders here. Each returns a
 * `DocNode`, an immutable node whose `n` is one of the `NodeData` kinds. A
 * plain string is always text: there is no node that holds markup, so a
 * writer turns every `text` node into escaped, marked text of its own format.
 * What a writer may need to trust is checked here, once, when the node is
 * built: class names and ids are slugs (`CLASS_RE`, `ID_RE`), a `link`'s
 * `href` is a documentation link that `docHref` (model/doc-link.ts) accepted
 * and that is absolute, a table row has no more cells than the table has
 * columns, and a list or table without items is already the sentence that
 * says so.
 *
 * Inline and block nodes mix: a table cell may hold a list or a definition
 * list, a paragraph may hold a definition list. A writer handles every kind
 * wherever it appears.
 *
 * Deterministic and DOM-free.
 */
import { docHref, isAbsoluteDoc } from './doc-link';

/** The text an empty value shows: never blank, never read as success. */
export const NONE = '—';

/** A table column, as the tree keeps it. */
export interface DocColumn {
  /** heading */
  readonly label: DocNode;
  /** a number column: right-aligned */
  readonly numeric: boolean;
  /** never wrapped (ids, ports, addresses) */
  readonly nowrap: boolean;
  /** an empty column to fill in on paper (a test plan's Result, Date, Signature): its cells stay empty */
  readonly blank: boolean;
}

/**
 * What a node is. Inline: text, seq, strong, em, code, small, span, br, ref,
 * link. Block: para, note, heading, list, pairs, table, image, figure, block.
 */
export type NodeData =
  /** untrusted text as written: a writer escapes it, shows invisible characters as marks (`markInvisible`), turns CR, LF and CRLF into line breaks and a tab into a space */
  | { readonly kind: 'text'; readonly text: string }
  /** inline content one after another */
  | { readonly kind: 'seq'; readonly items: ReadonlyArray<DocNode> }
  | { readonly kind: 'strong' | 'em' | 'code' | 'small'; readonly content: DocNode }
  /** a styled run: "ok", "warn", "bad" (verdicts), "muted", "none" (the "—" of an empty value), "tag", "nowrap", or a caller's own class */
  | { readonly kind: 'span'; readonly className: string; readonly content: DocNode }
  | { readonly kind: 'br' }
  /** a link to a section, part or heading of this document (`target` is its id) */
  | { readonly kind: 'ref'; readonly target: string; readonly content: DocNode }
  /** a documentation link: `href` is validated and absolute (http:, https: or file:) */
  | { readonly kind: 'link'; readonly href: string; readonly content: DocNode }
  /** a paragraph; className "none" for the sentence that stands for an empty list or table */
  | { readonly kind: 'para'; readonly className: string; readonly content: DocNode }
  /** a boxed paragraph: what a reader must know */
  | { readonly kind: 'note'; readonly content: DocNode }
  /** a heading inside a section or part (3, or 4 below that); `id` '' when it has none */
  | { readonly kind: 'heading'; readonly level: 3 | 4; readonly id: string; readonly content: DocNode }
  /** a bulleted list, never empty */
  | { readonly kind: 'list'; readonly className: string; readonly items: ReadonlyArray<DocNode> }
  /** label–value pairs; an empty value is already the "—" span */
  | { readonly kind: 'pairs'; readonly className: string; readonly rows: ReadonlyArray<readonly [DocNode, DocNode]> }
  /** a table, never without rows; an empty cell is already the "—" span, except in a `blank` column */
  | { readonly kind: 'table'; readonly columns: ReadonlyArray<DocColumn>; readonly rows: ReadonlyArray<ReadonlyArray<DocNode>>; readonly caption: DocNode | null; readonly className: string }
  /**
   * a picture: SVG text for HTML; for PDF the vector picture under `key`
   * (pdfDocument's `pictures`), '' when it has none. `width` and `height`
   * are the picture's size in CSS pixels, null when unknown.
   */
  | { readonly kind: 'image'; readonly svg: string; readonly alt: string; readonly width: number | null; readonly height: number | null; readonly key: string }
  /** a picture with its caption */
  | { readonly kind: 'figure'; readonly picture: DocNode; readonly caption: DocNode | null }
  /** blocks one after another */
  | { readonly kind: 'block'; readonly items: ReadonlyArray<DocNode> };

const BRAND = Symbol('doc-tree');

/** A node of the document tree. Made only by this module's builders. */
export class DocNode {
  /** @internal use the builders */
  constructor(
    readonly n: NodeData,
    brand: typeof BRAND,
  ) {
    if (brand !== BRAND) throw new Error('DocNode is built only by model/doc-tree.ts');
    Object.freeze(n);
    Object.freeze(this);
  }
}
const mk = (n: NodeData): DocNode => new DocNode(n, BRAND);

/** What a builder takes as content: a string (text), a number (its text), a node, or a list of them; null and undefined are nothing. */
export type Inline = string | number | DocNode | null | undefined | ReadonlyArray<Inline>;

/** A section's or part's body: one node, or nodes one after another (falsy ones are empty). */
export type Body = DocNode | ReadonlyArray<DocNode | null | undefined | false>;

const EMPTY = mk({ kind: 'text', text: '' });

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
export const INVISIBLE = /[\u{0}-\u{8}\u{B}-\u{1F}\u{7F}-\u{9F}\u{AD}\u{34F}\u{61C}\u{115F}-\u{1160}\u{17B4}-\u{17B5}\u{180B}-\u{180F}\u{200B}-\u{200F}\u{2028}-\u{202E}\u{2060}-\u{206F}\u{3164}\u{FE00}-\u{FE0F}\u{FEFF}\u{FFA0}\u{FFF9}-\u{FFFB}\u{1BCA0}-\u{1BCA3}\u{1D173}-\u{1D17A}\u{E0000}-\u{E0FFF}\u{D800}-\u{DFFF}]/gu;
/** letters written right to left (Hebrew, Arabic, Syriac, Thaana, N'Ko …, their presentation forms) */
export const RTL = /[֐-ࣿיִ-﷿ﹰ-ﻼ]|\ud802[\udc00-\udfff]|\ud803[\udc00-\ude7f]|\ud83a[\udc00-\udfff]|\ud83b[\udc00-\udeff]/;

/** The code point of a character as "U+202E" (at least four hex digits). */
export function codePointName(ch: string): string {
  return 'U+' + (ch.codePointAt(0) as number).toString(16).toUpperCase().padStart(4, '0');
}

/**
 * Text with every invisible or reordering character (see INVISIBLE)
 * replaced by its visible mark "⟨U+XXXX⟩", as the documents show it: for
 * text outside a document (a CSV cell, a label), so it reads the same as in
 * the printed document. Line breaks (CR, LF) and tabs are kept. Not escaped.
 */
export function markInvisible(s: string): string {
  INVISIBLE.lastIndex = 0;
  return s.replace(INVISIBLE, (ch) => (ch === '\r' ? ch : '⟨' + codePointName(ch) + '⟩'));
}

/** Whether text has right-to-left letters (not counting the invisible characters, which are shown as marks): a writer isolates it. */
export function hasRtl(s: string): boolean {
  INVISIBLE.lastIndex = 0;
  return RTL.test(s.replace(INVISIBLE, ''));
}

/** the class names a builder accepts: letters, digits and hyphens */
export const CLASS_RE = /^[a-z][a-z0-9-]*( [a-z][a-z0-9-]*)*$/;
/** an id or anchor: a slug */
export const ID_RE = /^[a-z][a-z0-9-]*$/;

function checkClass(c: string | undefined): string {
  if (c === undefined || c === '') return '';
  if (!CLASS_RE.test(c)) throw new Error(`html-doc: bad class "${c}"`);
  return c;
}

/** `id` if it is a slug; throws otherwise. */
export function checkId(id: string): string {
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

// ------------------------------------------------------------------ inline

/** Untrusted text as a node. */
export function text(raw: string): DocNode {
  return raw === '' ? EMPTY : mk({ kind: 'text', text: raw });
}

/** Content as one node: strings as text, numbers as their text, nodes as they are, lists as a sequence; null and undefined are empty. */
export function node(c: Inline): DocNode {
  if (c === null || c === undefined) return EMPTY;
  if (c instanceof DocNode) return c;
  if (typeof c === 'number') return text(String(c));
  if (typeof c === 'string') return text(c);
  return mk({ kind: 'seq', items: (c as ReadonlyArray<Inline>).map(node) });
}

/** Whether a node shows nothing (empty text, or a sequence or one-item block of such). */
export function isEmpty(d: DocNode): boolean {
  const n = d.n;
  if (n.kind === 'text') return n.text === '';
  if (n.kind === 'seq') return n.items.every(isEmpty);
  if (n.kind === 'block') return n.items.length === 0 || (n.items.length === 1 && isEmpty(n.items[0]));
  return false;
}

/** Content, or the "—" for nothing (null, undefined, '', an empty list). */
export function orNone(c: Inline): DocNode {
  const d = node(c);
  return isEmpty(d) ? span('none', NONE) : d;
}

/** Items joined by a separator, empty items left out. */
export function join(items: ReadonlyArray<Inline>, sep: Inline = ', '): DocNode {
  const parts = items.map(node).filter((d) => !isEmpty(d));
  const s = node(sep);
  const out: DocNode[] = [];
  parts.forEach((p, i) => {
    if (i) out.push(s);
    out.push(p);
  });
  return mk({ kind: 'seq', items: out });
}

/** Inline elements: emphasis, code, small and marked text. */
export const strong = (c: Inline): DocNode => mk({ kind: 'strong', content: node(c) });
export const em = (c: Inline): DocNode => mk({ kind: 'em', content: node(c) });
export const code = (c: Inline): DocNode => mk({ kind: 'code', content: node(c) });
export const small = (c: Inline): DocNode => mk({ kind: 'small', content: node(c) });
/** A span with a class ("ok", "warn", "bad", "muted", "none", "tag", "nowrap", or a caller's own `css` class). */
export const span = (className: string, c: Inline): DocNode => mk({ kind: 'span', className: checkClass(className), content: node(c) });
/** A line break. */
export const br = (): DocNode => mk({ kind: 'br' });

/** A link to an anchor in this document. */
export function ref(id: string, c: Inline): DocNode {
  return mk({ kind: 'ref', target: checkId(id), content: node(c) });
}

/**
 * A documentation link from the model: a link only when `docHref` accepts it
 * and it is absolute (an http:, https: or file: URL); otherwise, e.g. a
 * relative link without a `doc_base`, the link as muted text, which is never
 * a link. The text shown is `label` or the URL.
 *
 * `href` is the parsed URL (`new URL(…).href`: a punycode host, `\` as `/`,
 * non-ASCII percent-encoded), never the model's text, so every writer and
 * every viewer opens the same place: a browser and a PDF viewer parse `\`,
 * user info and non-ASCII hosts differently.
 */
export function docLink(raw: string, base?: string, label?: Inline): DocNode {
  const valid = docHref(raw, base);
  const shown = label === undefined || label === null || label === '' ? raw : label;
  if (!valid || !isAbsoluteDoc(valid)) return span('muted', shown);
  let href: string;
  try {
    href = new URL(valid).href;
  } catch {
    return span('muted', shown);
  }
  return mk({ kind: 'link', href, content: node(shown) });
}

// ------------------------------------------------------------------ blocks

/** A paragraph. */
export const para = (c: Inline, className?: string): DocNode => mk({ kind: 'para', className: checkClass(className), content: node(c) });
/** A note: a boxed paragraph for what a reader must know (what is unknown, what a result means). */
export const note = (c: Inline): DocNode => mk({ kind: 'note', content: node(c) });
/** A heading inside a section (level 3; level 4 for one below that). */
export function heading(c: Inline, level: 3 | 4 = 3, id?: string): DocNode {
  return mk({ kind: 'heading', level, id: id ? checkId(id) : '', content: node(c) });
}
/** A bulleted list; an empty one is "—". */
export function list(items: ReadonlyArray<Inline>, className?: string): DocNode {
  if (!items.length) return para(NONE, 'none');
  return mk({ kind: 'list', className: checkClass(className), items: items.map(node) });
}
/** Label–value pairs (a definition list); an empty value shows "—". */
export function pairs(rows: ReadonlyArray<readonly [Inline, Inline]>, className?: string): DocNode {
  return mk({ kind: 'pairs', className: checkClass(className), rows: rows.map(([k, v]) => [node(k), orNone(v)] as const) });
}
/** Nodes one after another (falsy ones are empty). */
export function block(parts: ReadonlyArray<DocNode | null | undefined | false>): DocNode {
  return mk({ kind: 'block', items: parts.map((p) => (p ? p : EMPTY)) });
}
/** A section's or part's body as one node. */
export function bodyNode(b: Body): DocNode {
  return b instanceof DocNode ? b : block(b);
}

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
export function table(t: TableSpec): DocNode {
  if (!t.rows.length) return para(t.empty === undefined ? NONE : t.empty, 'none');
  const columns = t.columns.map((c): DocColumn => {
    const k = typeof c === 'string' ? { label: c } : c;
    return { label: node(k.label), numeric: !!k.numeric, nowrap: !!k.nowrap, blank: !!k.blank };
  });
  const rows = t.rows.map((r) => {
    if (r.length > columns.length) throw new Error('html-doc: a row has more cells than the table has columns');
    return columns.map((c, i) => (c.blank ? node(r[i]) : orNone(r[i])));
  });
  const caption = t.caption === undefined || t.caption === null || t.caption === '' ? null : node(t.caption);
  return mk({ kind: 'table', columns, rows, caption, className: checkClass(t.className) });
}

/**
 * A picture from SVG text (a diagram as the SVG export writes it). `alt` is
 * text; `width` and `height` are kept only when both are finite and not 0.
 * `key` names its vector picture for the PDF (a slug), '' for none.
 */
export function svgImage(svg: string, alt: string, width?: number, height?: number, key = ''): DocNode {
  const sized = !!(width && height && Number.isFinite(width) && Number.isFinite(height));
  return mk({ kind: 'image', svg, alt, width: sized ? (width as number) : null, height: sized ? (height as number) : null, key: key ? checkId(key) : '' });
}

/** A figure: a picture with a caption (text). */
export function figure(img: DocNode, caption?: Inline): DocNode {
  return mk({ kind: 'figure', picture: img, caption: caption === undefined || caption === null || caption === '' ? null : node(caption) });
}

// ------------------------------------------------------------------ the document

/** A section: in the table of contents, starting on a new printed page. */
export interface DocSection {
  /** anchor (a slug, unique in the document) */
  id: string;
  /** heading (text) */
  title: string;
  /** its content */
  body: Body;
  /** printed on landscape pages (wide tables) */
  landscape?: boolean;
  /** subsections (listed in the table of contents under this one) */
  parts?: ReadonlyArray<DocPart>;
}

/** A subsection. */
export interface DocPart {
  id: string;
  title: string;
  body: Body;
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
  intro?: Body;
  sections: ReadonlyArray<DocSection>;
  /** extra CSS rules for HTML (built-in text, never model text); the PDF ignores them */
  css?: string;
  /** the document's language (default "en") */
  lang?: string;
}

/** The ids a document uses for itself, which no section, part or heading may take. */
export const RESERVED_IDS: ReadonlyArray<string> = ['top', 'contents'];

/**
 * Checks a document's anchors: every section and part id is a slug and
 * used once (also not one of RESERVED_IDS). Throws on a repeated id, as
 * both writers do.
 */
export function checkAnchors(d: DocSpec): void {
  const ids = new Set<string>(RESERVED_IDS);
  const unique = (id: string): void => {
    checkId(id);
    if (ids.has(id)) throw new Error(`html-doc: the id "${id}" is used twice`);
    ids.add(id);
  };
  for (const s of d.sections) {
    unique(s.id);
    for (const p of s.parts || []) unique(p.id);
  }
}
