// Pages, links, outline and the file assembly (model/pdf-pages.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load } from './helpers.mjs';
import { readPdf, pageTexts } from './pdf-reader.mjs';

const P = load('model/pdf-pages.js');
const T = load('model/pdf-text.js');

function sample(compress) {
  const d = new P.PdfDocument();
  const a = d.addPage(595.28, 841.89);
  a.text(T.toWinAnsi('Hello (world) \\ 100% </endstream endobj>'), 72, 700, 'regular', 10);
  a.rect(10, 10, 50, 20, [0.9, 0.9, 0.9], [0, 0, 0]);
  a.line(0, 0, 100, 100);
  a.link(72, 700, 50, 12, { page: 1, y: 800 });
  a.link(72, 680, 50, 12, { uri: 'https://example.org/a b?x=é' });
  const b = d.addPage(841.89, 595.28);
  b.text('Second', 72, 500, 'bold', 12);
  d.outline = [{ title: 'One → 中', page: 0, y: 800, children: [{ title: 'Sub', page: 1, y: 500 }] }, { title: 'Two', page: 1, y: 500 }];
  return d.build({ title: 'Tête', id: 'a1b2', compress });
}

test('a document: structure valid, pages sized, text readable, deterministic', () => {
  for (const c of [true, false]) {
    const bytes = sample(c);
    const pdf = readPdf(bytes);
    assert.deepEqual(Array.from(sample(c)), Array.from(bytes));
    const pages = pageTexts(pdf);
    assert.equal(pages.length, 2);
    assert.match(pages[0].dict, /\/MediaBox \[0 0 595.28 841.89\]/);
    assert.match(pages[1].dict, /\/MediaBox \[0 0 841.89 595.28\]/);
    assert.deepEqual(pages[0].text, ['Hello (world) \\ 100% </endstream endobj>']);
    assert.deepEqual(pages[1].text, ['Second']);
    assert.match(pdf.trailer, /\/ID \[<a1b2> <a1b2>\]/);
    assert.match(pdf.source, /\/URI \(https:\/\/example\.org\/a%20b\?x=%C3%A9\)/);
    assert.match(pdf.source, /\/Title <FEFF00540000EA|\/Title <FEFF0054/);
    assert.equal((pdf.source.match(/\/Type \/Outlines/g) || []).length, 1);
    assert.match(pdf.source, /\/Count 3/);
    if (c) assert.ok(/\/Filter \/FlateDecode/.test(pdf.source));
  }
});

test('nothing active in a file: no script, action other than a link, form, file or encryption', () => {
  const s = Buffer.from(sample(false)).toString('latin1');
  for (const k of ['/JavaScript', '/JS', '/OpenAction', '/AA', '/Launch', '/SubmitForm', '/ImportData', '/GoToR', '/EmbeddedFile', '/AcroForm', '/Encrypt', '/Metadata']) assert.ok(!s.includes(k + ' ') && !s.includes(k + '\n') && !s.includes(k + '/') && !s.includes(k + '>'), k);
});

test('colours parse', () => {
  assert.deepEqual(P.parseColor('#fff'), [1, 1, 1]);
  assert.deepEqual(P.parseColor('#000000'), [0, 0, 0]);
  assert.equal(P.parseColor('url(#x)'), null);
  assert.equal(P.parseColor('none'), null);
  assert.deepEqual(P.parseColor('rgb(255, 0, 0)'), [1, 0, 0]);
});
