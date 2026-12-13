// Documentation links in the documents (it-security PDF-EXPORT F2, I1): a link is the parsed URL, the same in
// the HTML and the PDF, and the address the PDF prints is the /URI it opens; a file: link to another machine
// is printed in the PDF but never clickable.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load } from './helpers.mjs';
import { readPdf, pageTexts } from './pdf-reader.mjs';

const T = load('model/doc-tree.js');
const H = load('model/html-doc.js');
const W = load('model/pdf-doc.js');

/** A one-section document holding these links; its PDF's /URI targets, its printed text and its HTML. */
function both(links) {
  const spec = { title: 'Links', sections: [{ id: 'links', title: 'Links', body: links.map((l) => T.para(T.docLink(l))) }] };
  const pdf = readPdf(W.pdfDocument(spec, { compress: false }));
  const uris = [...pdf.source.matchAll(/\/URI \(([^)]*)\)/g)].map((m) => m[1]);
  const text = pageTexts(pdf).map((p) => p.text.join(' ')).join('\n');
  const hrefs = [...H.htmlDocument(spec).matchAll(/<a href="(http[^"]*|file[^"]*)"/g)].map((m) => m[1].replace(/&amp;/g, '&'));
  return { uris, text, hrefs };
}

test('a link is the parsed URL: a backslash before user info goes to the same host in the HTML and the PDF, and the printed address is the /URI', () => {
  const raw = 'https://a.example\\@b.example/';
  const href = T.docLink(raw).n.href;
  assert.equal(new URL(href).host, 'a.example');
  assert.equal(href, 'https://a.example/@b.example/');
  const { uris, text, hrefs } = both([raw]);
  assert.deepEqual(hrefs, [href], 'the HTML opens the parsed URL');
  assert.ok(uris.length >= 1 && uris.every((u) => u === href), uris.join(' '));
  assert.equal(new URL(uris[0]).host, 'a.example');
  assert.ok(text.includes('(' + uris[0] + ')'), 'the printed address equals the /URI');
});

test('a non-ASCII host is written in punycode, the same in both files; the label stays as written', () => {
  const raw = 'https://paуpal.example/doc';
  const href = T.docLink(raw).n.href;
  assert.match(href, /^https:\/\/xn--[a-z0-9-]+\.example\/doc$/);
  const { uris, hrefs, text } = both([raw]);
  assert.deepEqual(hrefs, [href]);
  assert.ok(uris.every((u) => u === href));
  assert.ok(text.includes('(' + href + ')'));
});

test('a file: link to another machine is printed in the PDF, never a /URI; a local file: link and the HTML stay links', () => {
  const remote = 'file://fileserver/share/rack-12.pdf';
  const local = 'file:///srv/docs/rack-12.pdf';
  const { uris, text, hrefs } = both([remote, local]);
  assert.deepEqual(uris, [local], 'only the local file is a link in the PDF');
  assert.ok(text.includes('file://fileserver/share/rack-12.pdf'), 'the remote one is printed');
  assert.deepEqual(hrefs, [remote, local], 'the HTML keeps both links, as the app does');
  assert.equal(load('model/doc-link.js').isRemoteFile(remote), true);
  assert.equal(load('model/doc-link.js').isRemoteFile(local), false);
  assert.equal(load('model/doc-link.js').isRemoteFile('https://fileserver/share'), false);
});
