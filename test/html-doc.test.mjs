// The standalone HTML document writer (src/model/html-doc.ts): the design
// report and the cable and port plan are built on it. Model text is
// untrusted: it is escaped, invisible and reordering characters are made
// visible, and only validated absolute documentation links become links.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load } from './helpers.mjs';

const H = load('model/html-doc.js');

const HOSTILE = '<script>alert(1)</script> "q" \'a\' & </style> \u2028x\u2029 \u202eevil\u202c \u200b <img src=x onerror=alert(1)>';

function doc(value) {
  return H.htmlDocument({
    title: value,
    subtitle: value,
    meta: [['Model', value]],
    intro: [H.para(value)],
    sections: [
      {
        id: 'one',
        title: value,
        body: [H.para(['Label: ', value]), H.table({ columns: ['A', { label: 'B', numeric: true }, { label: 'Result', blank: true }], rows: [[value, 3, ''], ['', null, '']] }), H.list([value]), H.pairs([[value, value]]), H.note(value)],
        parts: [{ id: 'one-a', title: value, body: H.para(H.code(value)) }],
      },
      { id: 'two', title: 'Wide', landscape: true, body: H.table({ columns: ['X'], rows: [], empty: 'No rows.' }) },
    ],
  });
}

/** The elements, attributes and URLs of a document, by a tokenizer good enough for this writer's output. */
function tags(html) {
  return [...html.matchAll(/<([a-zA-Z][a-zA-Z0-9]*)([^>]*)>/g)].map((m) => ({ name: m[1].toLowerCase(), attrs: m[2] }));
}

test('a document is standalone: charset, CSP, no script, no event handler, no external URL', () => {
  const html = doc('Plain');
  assert.match(html, /^<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">/);
  assert.doesNotMatch(html, /<script|<iframe|<object|<embed|<link|<base|<form/i);
  for (const t of tags(html)) assert.doesNotMatch(t.attrs, /\son[a-z]+\s*=/i, t.name);
  assert.doesNotMatch(html, /(?:src|href)="(?!#|data:)/);
  assert.match(html, /<nav class="toc" id="contents">.*<a href="#one">Plain<\/a><ol><li><a href="#one-a">Plain<\/a><\/li><\/ol><\/li>/s);
  assert.match(html, /<section class="sec landscape" id="two">/);
  assert.match(html, /@page wide\{size:landscape\}/);
  assert.match(html, /thead\{display:table-header-group\}/);
  assert.match(html, /<p class="none">No rows\.<\/p>/, 'an empty table is a sentence');
  assert.match(html, /<td class="num"><span class="none">—<\/span><\/td><td class="blank"><\/td>/, 'empty is "—", a blank column stays empty');
  assert.equal(doc('Plain'), html, 'deterministic');
});

test('hostile text gives no element, attribute or character reference of its own', () => {
  const html = doc(HOSTILE);
  const names = new Set(tags(html).map((t) => t.name));
  assert.ok(!names.has('script') && !names.has('img'), [...names].join(','));
  assert.equal((html.match(/<style>/g) || []).length, 1);
  assert.equal((html.match(/<\/style>/g) || []).length, 1, 'the text "</style>" is escaped');
  assert.doesNotMatch(html, /<[^>]*onerror=/i);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt; &quot;q&quot; &#39;a&#39; &amp; &lt;\/style&gt;/);
  // invisible and reordering characters are shown, never written
  for (const c of ['\u2028', '\u2029', '\u202e', '\u202c', '\u200b']) assert.ok(!html.includes(c), 'U+' + c.charCodeAt(0).toString(16));
  assert.match(html, /<span class="ctl">⟨U\+202E⟩<\/span>evil<span class="ctl">⟨U\+202C⟩<\/span>/);
  assert.match(html, /<title>&lt;script&gt;alert\(1\)&lt;\/script&gt;[^<]*⟨U\+2028⟩x⟨U\+2029⟩[^<]*<\/title>/, 'the title holds text only');
});

test('text: line breaks, tabs, controls, lone surrogates and right-to-left isolation', () => {
  assert.equal(H.inline(H.text('a\r\nb\rc\nd\te')), 'a<br>b<br>c<br>d e');
  assert.equal(H.inline(H.text('x\u0000y\u007fz\u0085')), 'x<span class="ctl">⟨U+0000⟩</span>y<span class="ctl">⟨U+007F⟩</span>z<span class="ctl">⟨U+0085⟩</span>');
  assert.equal(H.inline(H.text('\ud800')), '<span class="ctl">⟨U+D800⟩</span>');
  assert.equal(H.inline(H.text('😀')), '😀', 'a surrogate pair is a character');
  assert.equal(H.inline(H.text('שלום:2')), '<bdi>שלום:2</bdi>');
  assert.equal(H.inline(['a', 1, null, undefined, H.strong('b<')]), 'a1<strong>b&lt;</strong>');
  assert.equal(H.inline(H.orNone('')), '<span class="none">—</span>');
  assert.equal(H.inline(H.orNone([])), '<span class="none">—</span>');
  assert.equal(H.inline(H.join(['a', '', null, 'b'], ' › ')), 'a › b');
});

test('links: only validated absolute documentation links, with noopener; anchors are slugs', () => {
  assert.equal(H.inline(H.docLink('https://wiki.example/a?b=1&c="2"')), '<a href="https://wiki.example/a?b=1&amp;c=&quot;2&quot;" rel="noopener noreferrer" target="_blank">https://wiki.example/a?b=1&amp;c=&quot;2&quot;</a>');
  for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,<b>x</b>', 'vbscript:x', ' java\tscript:x', 'https://ok.example/\u202efdp.exe']) {
    const h = H.inline(H.docLink(bad));
    assert.ok(!h.includes('<a'), bad + ' → ' + h);
  }
  assert.ok(!H.inline(H.docLink('notes/r1.pdf')).includes('<a'), 'a relative link without a base is text');
  assert.match(H.inline(H.docLink('notes/r1.pdf', 'https://docs.example/net')), /^<a href="https:\/\/docs\.example\/net\/notes\/r1\.pdf"/);
  assert.equal(H.inline(H.ref('sec-1', 'x')), '<a href="#sec-1">x</a>');
  assert.throws(() => H.ref('x" onclick="a', 'x'));
  assert.throws(() => H.span('a"b', 'x'));
  assert.equal(H.slug('dev', 'Core <R1> / Gi0/1'), 'dev-core-r1-gi0-1');
  assert.equal(H.slug('dev', 'ש'), 'dev');
  assert.throws(() => H.htmlDocument({ title: 't', sections: [{ id: 'a', title: 'a', body: [] }, { id: 'a', title: 'b', body: [] }] }), /used twice/);
  assert.throws(() => H.htmlDocument({ title: 't', css: '</style><script>', sections: [] }));
  assert.throws(() => new H.Html('<script>', Symbol('x')), 'nodes are built only by the tree');
});

test('images: SVG as a data: URI inside <img>, its text never in the page', () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg"><text>"</text><script>alert(1)</script></svg>';
  const h = H.inline(H.figure(H.svgImage(svg, 'Physical "core" <b>', 640.4, 300), 'Physical'));
  assert.match(h, /^<figure><img class="diagram" src="data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+" alt="Physical &quot;core&quot; &lt;b&gt;" width="640" height="300"><figcaption>Physical<\/figcaption><\/figure>$/);
  assert.ok(!h.includes('<script'));
  const b64 = h.match(/base64,([^"]+)/)[1];
  assert.equal(Buffer.from(b64, 'base64').toString('utf8'), svg);
});

test('every default-ignorable character is marked, in HTML and by markInvisible (CSV, labels)', () => {
  const cps = [0x1, 0x1f, 0x85, 0xad, 0x34f, 0x61c, 0x115f, 0x1160, 0x17b4, 0x17b5, 0x180b, 0x180e, 0x180f, 0x200b, 0x200f, 0x2028, 0x202e, 0x2060, 0x2066, 0x206f, 0x3164, 0xfe00, 0xfe0f, 0xfeff, 0xffa0, 0xfff9, 0x1bca0, 0x1bca3, 0x1d173, 0x1d17a, 0xe0001, 0xe0041, 0xe007f, 0xe0100, 0xe01ef];
  for (const cp of cps) {
    const ch = String.fromCodePoint(cp);
    const want = '⟨U+' + cp.toString(16).toUpperCase().padStart(4, '0') + '⟩';
    assert.equal(H.markInvisible('a' + ch + 'b'), 'a' + want + 'b', want);
    assert.equal(H.inline(H.text('a' + ch + 'b')), 'a<span class="ctl">' + want + '</span>b', want);
  }
  assert.equal(H.markInvisible('a\tb\nc\r\nd'), 'a\tb\nc\r\nd', 'tabs and line breaks stay');
  assert.equal(H.markInvisible('C-‮12‬'), 'C-⟨U+202E⟩12⟨U+202C⟩');
  assert.equal(H.markInvisible('\ud800x'), '⟨U+D800⟩x', 'a lone surrogate');
  assert.equal(H.markInvisible('😀 ש é'), '😀 ש é', 'visible characters stay, right-to-left letters too');
});

test('plainText: attribute values and the title carry no markup, only escaped text with visible marks', () => {
  assert.equal(H.plainText('a<script>"x"&\'y\''), 'a&lt;script&gt;&quot;x&quot;&amp;&#39;y&#39;');
  assert.equal(H.plainText('C-‮12\tz\r\nw'), 'C-⟨U+202E⟩12 z w');
  assert.equal(H.plainText('ש<b>'), 'ש&lt;b&gt;', 'no <bdi> or other element in an attribute');
  const doc = H.htmlDocument({ title: 'T<img src=x onerror=1>‮', sections: [{ id: 'a', title: 'A', body: H.svgImage('<svg/>', 'alt"<script>') }] });
  assert.match(doc, /<title>T&lt;img src=x onerror=1&gt;⟨U\+202E⟩<\/title>/);
  assert.match(doc, /alt="alt&quot;&lt;script&gt;"/);
  assert.doesNotMatch(doc, /<img src=x|<script/);
});

test('the document tree (model/doc-tree.ts): what both writers read, checked when it is built', () => {
  const T = load('model/doc-tree.js');
  assert.equal(H.Html, T.DocNode, 'html-doc builds the same tree');
  assert.deepEqual(T.text('<b>').n, { kind: 'text', text: '<b>' }, 'text stays text, as written');
  assert.equal(T.node(['a', 2, null]).n.kind, 'seq');
  assert.deepEqual(T.orNone([]).n.className, 'none');
  assert.deepEqual(T.join(['a', '', 'b'], T.br()).n.items.map((x) => x.n.kind), ['text', 'br', 'text']);
  // a link is validated and absolute, or it is text
  assert.deepEqual(T.docLink('https://x.example/a').n.kind, 'link');
  for (const bad of ['javascript:alert(1)', 'rel/a', 'data:text/html,x']) assert.equal(T.docLink(bad).n.kind, 'span', bad);
  assert.equal(T.docLink('rel/a', 'https://b.example/d').n.href, 'https://b.example/d/rel/a');
  // an empty list or table is already its sentence; a table's empty cells are already "—" (not in a blank column)
  assert.equal(T.list([]).n.kind, 'para');
  assert.equal(T.table({ columns: ['A'], rows: [], empty: 'No rows.' }).n.kind, 'para');
  const t = T.table({ columns: ['A', { label: 'B', blank: true }], rows: [['', '']] }).n;
  assert.deepEqual([t.rows[0][0].n.kind, t.rows[0][1].n.kind], ['span', 'text']);
  assert.deepEqual(t.columns.map((c) => [c.numeric, c.nowrap, c.blank]), [[false, false, false], [false, false, true]]);
  assert.throws(() => T.table({ columns: ['A'], rows: [['a', 'b']] }), /more cells/);
  // an image's size only when both are known; its key is a slug
  assert.deepEqual([T.svgImage('<svg/>', 'a', 3, NaN).n.width, T.svgImage('<svg/>', 'a', 3, 4, 'diagram-1').n.key], [null, 'diagram-1']);
  assert.throws(() => T.svgImage('<svg/>', 'a', 3, 4, 'x"y'), /bad id/);
  assert.throws(() => T.checkAnchors({ title: 't', sections: [{ id: 'contents', title: 'c', body: [] }] }), /used twice/);
  assert.ok(Object.isFrozen(T.br()), 'a node is immutable');
});
