/**
 * The HTML writer of the document tree (model/doc-tree.ts): the design
 * report and the cable and port plan as standalone HTML. One file, readable and printable without
 * NetAtlas, that loads nothing and runs nothing:
 *
 *  - a Content-Security-Policy `<meta>` that allows inline styles and data:
 *    images only (no script, no fetch, no frame, no form, no base);
 *  - inline CSS for screen and print: page breaks between sections, table
 *    headers repeated on every printed page, a landscape page for wide tables;
 *  - a table of contents with in-page anchors.
 *
 * Model text is untrusted. The tree holds it only as text nodes (`text`,
 * or a plain string where an `Inline` is taken), which this writer
 * HTML-escapes; line breaks (CR, LF, CRLF) become `<br>`, and every invisible or reordering character (C0/C1 controls,
 * zero-width characters, bidirectional overrides and isolates, line and
 * paragraph separators, the byte order mark) is shown as a visible `⟨U+XXXX⟩`
 * mark, so a hostile label can neither hide text nor make "port 2" print as
 * "port 3". Text with right-to-left letters is isolated (`<bdi>`), so it can't
 * reorder the text around it. Markup comes only from this writer: tag and
 * attribute names are fixed here, ids and classes are slugs (checked by the
 * tree's builders), and the only links are documentation links that
 * `docHref` (model/doc-link.ts) accepted and that are absolute. An image is a `data:image/svg+xml` or
 * `data:image/png` URI built here from its bytes, so a browser shows it as
 * a picture: an SVG inside `<img>` runs no script and loads nothing.
 *
 * The builders are the tree's, re-exported here, so a document's code reads
 * the same for both writers.
 *
 * Deterministic: the same tree gives the same bytes (no time, no random
 * ids). DOM-free, so node tests use it directly.
 */
import { base64 } from './base64';
import { Body, DocNode, DocSpec, Inline, INVISIBLE, bodyNode, checkId, codePointName, hasRtl, markInvisible, node, pairs, RESERVED_IDS } from './doc-tree';

export {
  NONE,
  Inline,
  Body,
  Column,
  TableSpec,
  DocSection,
  DocPart,
  DocSpec,
  markInvisible,
  slug,
  text,
  orNone,
  join,
  strong,
  em,
  code,
  small,
  span,
  br,
  ref,
  docLink,
  para,
  note,
  heading,
  list,
  pairs,
  block,
  table,
  svgImage,
  figure,
} from './doc-tree';
/** A node of the document tree (the name the documents' code uses). */
export { DocNode as Html } from './doc-tree';

// ------------------------------------------------------------------ rendering

/** `s` escaped for HTML text and attribute values (`&`, `<`, `>`, `"`, `'`). Nothing else changed. */
export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** Untrusted text as HTML: escaped, invisible characters shown as `⟨U+XXXX⟩`, a tab as a space, line breaks kept (`<br>`), right-to-left text isolated. */
function textHtml(raw: string): string {
  const s = raw.replace(/\r\n?/g, '\n');
  let out = '';
  let last = 0;
  INVISIBLE.lastIndex = 0;
  for (let m = INVISIBLE.exec(s); m; m = INVISIBLE.exec(s)) {
    out += escapeHtml(s.slice(last, m.index)) + '<span class="ctl">⟨' + codePointName(m[0]) + '⟩</span>';
    last = m.index + m[0].length;
  }
  out += escapeHtml(s.slice(last));
  out = out.replace(/\t/g, ' ').replace(/\n/g, '<br>');
  // right-to-left letters, not the marks of invisible characters (an Arabic letter mark is marked, not a letter)
  return hasRtl(s) ? '<bdi>' + out + '</bdi>' : out;
}

/** Untrusted text for an attribute value or `<title>`: invisible characters shown as `⟨U+XXXX⟩`, line breaks and tabs as spaces, escaped. No markup. */
export function plainText(raw: string): string {
  return escapeHtml(markInvisible(raw.replace(/\r\n?/g, '\n')).replace(/[\t\n\r]/g, ' '));
}

const cls = (c: string): string => (c ? ` class="${c}"` : '');

/** A node as HTML. */
function render(d: DocNode): string {
  const n = d.n;
  switch (n.kind) {
    case 'text':
      return textHtml(n.text);
    case 'seq':
      return n.items.map(render).join('');
    case 'strong':
    case 'em':
    case 'code':
    case 'small':
      return `<${n.kind}>` + render(n.content) + `</${n.kind}>`;
    case 'span':
      return '<span' + cls(n.className) + '>' + render(n.content) + '</span>';
    case 'br':
      return '<br>';
    case 'ref':
      return '<a href="#' + n.target + '">' + render(n.content) + '</a>';
    case 'link':
      return '<a href="' + escapeHtml(n.href) + '" rel="noopener noreferrer" target="_blank">' + render(n.content) + '</a>';
    case 'para':
      return '<p' + cls(n.className) + '>' + render(n.content) + '</p>';
    case 'note':
      return '<p class="note">' + render(n.content) + '</p>';
    case 'heading':
      return `<h${n.level}${n.id ? ' id="' + n.id + '"' : ''}>` + render(n.content) + `</h${n.level}>`;
    case 'list':
      return '<ul' + cls(n.className) + '>' + n.items.map((i) => '<li>' + render(i) + '</li>').join('') + '</ul>';
    case 'pairs':
      return '<dl' + cls(n.className ? 'pairs ' + n.className : 'pairs') + '>' + n.rows.map(([k, v]) => '<dt>' + render(k) + '</dt><dd>' + render(v) + '</dd>').join('') + '</dl>';
    case 'block':
      return n.items.map(render).join('\n');
    case 'table': {
      const tdClass = (c: { numeric: boolean; nowrap: boolean; blank: boolean }): string => {
        const k = [c.numeric ? 'num' : '', c.nowrap ? 'nowrap' : '', c.blank ? 'blank' : ''].filter((x) => x).join(' ');
        return k ? ' class="' + k + '"' : '';
      };
      const head = '<thead><tr>' + n.columns.map((c) => '<th' + tdClass(c) + '>' + render(c.label) + '</th>').join('') + '</tr></thead>';
      const body = n.rows.map((r) => '<tr>' + n.columns.map((c, i) => '<td' + tdClass(c) + '>' + render(r[i]) + '</td>').join('') + '</tr>').join('\n');
      const cap = n.caption ? '<caption>' + render(n.caption) + '</caption>' : '';
      return '<table' + cls(n.className) + '>' + cap + head + '<tbody>\n' + body + '\n</tbody></table>';
    }
    case 'image': {
      // an <img> with a data: URI: the browser shows it as an image, which runs no script and loads nothing, whatever the SVG holds
      const size = n.width !== null && n.height !== null ? ` width="${Math.round(n.width)}" height="${Math.round(n.height)}"` : '';
      return `<img class="diagram" src="data:image/svg+xml;base64,${base64(n.svg)}" alt="${plainText(n.alt)}"${size}>`;
    }
    case 'figure':
      return '<figure>' + render(n.picture) + (n.caption ? '<figcaption>' + render(n.caption) + '</figcaption>' : '') + '</figure>';
  }
}

/** Inline content as HTML: strings as text, numbers as written, nodes as built, lists joined; null, undefined and '' are empty. */
export function inline(c: Inline): string {
  return render(node(c));
}

// ------------------------------------------------------------------ the document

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

/** The whole document as one HTML file (UTF-8). Throws on a repeated id. */
export function htmlDocument(d: DocSpec): string {
  const ids = new Set<string>(RESERVED_IDS);
  const unique = (id: string): string => {
    checkId(id);
    if (ids.has(id)) throw new Error(`html-doc: the id "${id}" is used twice`);
    ids.add(id);
    return id;
  };
  const body = (b: Body): string => render(bodyNode(b));
  const toc =
    '<nav class="toc" id="contents"><h2>Contents</h2><ol>' +
    d.sections
      .map(
        (s) =>
          '<li><a href="#' +
          checkId(s.id) +
          '">' +
          textHtml(s.title) +
          '</a>' +
          (s.parts && s.parts.length ? '<ol>' + s.parts.map((p) => '<li><a href="#' + checkId(p.id) + '">' + textHtml(p.title) + '</a></li>').join('') + '</ol>' : '') +
          '</li>',
      )
      .join('\n') +
    '</ol></nav>';
  const sections = d.sections
    .map((s) => {
      const head = '<section class="sec' + (s.landscape ? ' landscape' : '') + '" id="' + unique(s.id) + '">\n<h2>' + textHtml(s.title) + '</h2>\n' + body(s.body);
      const parts = (s.parts || []).map((p) => '\n<section class="part" id="' + unique(p.id) + '">\n<h3>' + textHtml(p.title) + '</h3>\n' + body(p.body) + '\n</section>').join('');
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
    textHtml(d.title) +
    '</h1>\n' +
    (d.subtitle ? '<p class="subtitle">' + textHtml(d.subtitle) + '</p>\n' : '') +
    (d.meta && d.meta.length ? render(pairs(d.meta, 'meta')) + '\n' : '') +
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
