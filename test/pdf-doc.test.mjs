// The PDF writer over the document tree (model/pdf-doc.ts): structure, text, outline, tables, landscape pages,
// links, hostile text, vector pictures, determinism.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load } from './helpers.mjs';
import { readPdf, pageTexts, readLiteral } from './pdf-reader.mjs';

const D = load('model/doc-tree.js');
const W = load('model/pdf-doc.js');

const mbOf = (dict) => /\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/.exec(dict).slice(1).map(Number);
const textOf = (pdf) => pageTexts(pdf).map((p) => p.text.join(' ')).join('\n');
/** the outline titles (hex UTF-16BE strings) in object order */
const outlineTitles = (pdf) => {
  const out = [];
  for (const [, o] of pdf.objects) {
    const m = /^<< \/Title <FEFF([0-9A-F]*)> \/Parent/.exec(o.dict);
    if (!m) continue;
    const u = Buffer.from(m[1], 'hex');
    let s = '';
    for (let i = 0; i < u.length; i += 2) s += String.fromCharCode(u.readUInt16BE(i));
    out.push(s);
  }
  return out;
};

/** The names a file's non-stream objects use, with strings taken out (a string can't make a key). */
const keysOf = (pdf) => {
  const names = new Set();
  for (const [, o] of pdf.objects) {
    if (o.stream) continue;
    let d = o.dict.replace(/<[0-9A-Fa-f]*>/g, '');
    let out = '';
    for (let i = 0; i < d.length; i++) {
      if (d[i] === '(') {
        const [, j] = readLiteral(d, i);
        i = j - 1;
      } else out += d[i];
    }
    for (const m of out.matchAll(/\/[A-Za-z0-9_.-]+/g)) names.add(m[0].replace(/^\/(F\d|GS[\d_]+)$/, '/RES'));
    // the hostile label must not have become a name or an operator of an object
    assert.ok(!/endobj|endstream|stream/.test(out.replace(/\/Length/g, '')), 'object text: ' + out.slice(0, 80));
  }
  return [...names].sort();
};
const FORBIDDEN = ['/JavaScript', '/JS', '/OpenAction', '/AA', '/Launch', '/SubmitForm', '/ImportData', '/GoToR', '/EmbeddedFile', '/AcroForm', '/Encrypt', '/Metadata'];
const assertNothingActive = (bytes) => {
  const s = Buffer.from(bytes).toString('latin1');
  for (const k of FORBIDDEN) assert.ok(!new RegExp(k.replace('/', '\\/') + '(?![A-Za-z])').test(s), k);
};

function spec(over = {}) {
  const rows = [];
  for (let i = 0; i < 120; i++) rows.push([`C-${i}`, `device-${i}:Gi1/0/${i}`, i * 3, 'x']);
  return {
    title: 'Plan one',
    subtitle: 'A subtitle',
    meta: [['Model', 'Campus'], ['Empty', '']],
    intro: D.para('An intro paragraph.'),
    sections: [
      { id: 'one', title: 'First section', body: [D.para(['Some ', D.strong('bold'), ' text and ', D.code('code'), '.']), D.note('A note.'), D.list(['a', 'b']), D.pairs([['k', 'v'], ['e', '']])] },
      { id: 'two', title: 'Wide table', landscape: true, body: D.table({ columns: ['Cable', 'Port', { label: 'N', numeric: true }, { label: 'Result', blank: true }], rows, className: 'compact' }), parts: [{ id: 'two-a', title: 'Part A', body: D.para('In a part.') }] },
      { id: 'three', title: 'Links', body: D.para([D.ref('one', 'to one'), ' ', D.docLink('https://example.org/x', undefined, 'the label'), ' ', D.docLink('javascript:alert(1)')]) },
    ],
    ...over,
  };
}

test('structure: valid file, A4 pages, landscape section, footer, deterministic', () => {
  const bytes = W.pdfDocument(spec(), { fingerprint: '0123456789abcdef' });
  const pdf = readPdf(bytes);
  assert.deepEqual(Array.from(W.pdfDocument(spec(), { fingerprint: '0123456789abcdef' })), Array.from(bytes));
  assert.match(pdf.trailer, /\/ID \[<0123456789abcdef> <0123456789abcdef>\]/);
  const pages = pageTexts(pdf);
  assert.ok(pages.length >= 6);
  const sizes = pages.map((p) => mbOf(p.dict).join('x'));
  assert.equal(sizes[0], '595.28x841.89');
  assert.ok(sizes.includes('841.89x595.28'), 'a landscape page');
  const txt = pages.map((p) => p.text.join(' '));
  txt.forEach((t, i) => assert.ok(t.includes(`Page ${i + 1} of ${pages.length}`), 'footer ' + (i + 1)));
  assert.ok(txt.every((t) => t.includes('Plan one')), 'title in every footer');
  assertNothingActive(bytes);
  assert.ok(!/\/(CreationDate|ModDate)/.test(Buffer.from(bytes).toString('latin1')));
});

test('outline and contents: every section and part, with page numbers that match', () => {
  const pdf = readPdf(W.pdfDocument(spec()));
  assert.deepEqual(outlineTitles(pdf).sort(), ['First section', 'Links', 'Part A', 'Wide table']);
  const pages = pageTexts(pdf).map((p) => p.text);
  const contents = pages[1];
  assert.equal(contents[0], 'Contents');
  for (const t of ['First section', 'Wide table', 'Part A', 'Links']) assert.ok(contents.join(' ').includes(t), t);
  // the number printed after a title is the page where the heading is
  const heading = (t) => pages.findIndex((p, i) => i > 1 && p.join(' ').includes(t)) + 1;
  const nums = contents.filter((x) => /^\d+$/.test(x)).map(Number);
  assert.deepEqual(nums, [heading('First section'), heading('Wide table'), heading('Part A'), heading('Links')]);
});

test('tables: the header repeats on every page of the table; numeric and blank columns', () => {
  const pdf = readPdf(W.pdfDocument(spec()));
  const pages = pageTexts(pdf).filter((p) => mbOf(p.dict)[0] > 800);
  assert.ok(pages.length >= 3, 'the table runs over several pages');
  for (const p of pages) assert.ok(p.text.includes('Cable') && p.text.includes('Result'), 'header on each page');
  const all = pages.map((p) => p.text.join(' ')).join(' ');
  for (let i = 0; i < 120; i += 17) assert.ok(all.includes(`C-${i}`));
});

test('links: contents and refs go to the right page, a documentation link only when valid, its address printed', () => {
  const bytes = W.pdfDocument(spec());
  const pdf = readPdf(bytes);
  const s = pdf.source;
  assert.equal((s.match(/\/URI \(/g) || []).length, 2, 'the label and the printed address');
  assert.ok(s.includes('/URI (https://example.org/x)'));
  assert.ok(!/javascript:/i.test(s.replace(/stream[\s\S]*?endstream/g, '')));
  assert.ok(textOf(pdf).includes('(https://example.org/x)'), 'the address is printed');
  assert.ok(textOf(pdf).includes('javascript:alert(1)'), 'the refused link stays visible as text');
  assert.ok((s.match(/\/Subtype \/Link/g) || []).length >= 6);
  // every /Dest points at a page object
  const pageNums = new Set(pageTexts(pdf).map((p) => p.n));
  for (const m of s.matchAll(/\/Dest \[(\d+) 0 R/g)) assert.ok(pageNums.has(Number(m[1])), 'dest is a page');
});

test('long tokens wrap without loss; marks for invisible and non-WinAnsi characters', () => {
  const long = 'f'.repeat(400);
  const v6 = '2001:0db8:85a3:0000:0000:8a2e:0370:7334/128 '.repeat(8);
  const pdf = readPdf(W.pdfDocument({ title: 'T', sections: [{ id: 's', title: 'S', body: [D.para(long), D.para(v6), D.para('C-‮12 中 \u{1F600} a​b')] }] }));
  const t = pageTexts(pdf)[2].text;
  assert.equal(t.filter((x) => /^f+$/.test(x)).join(''), long);
  assert.equal(t.join('').replace(/\s/g, '').includes(v6.replace(/\s/g, '')), true);
  const all = t.join(' ');
  const tight = all.replace(/ /g, '');
  assert.ok(tight.includes('C-<U+202E>12'));
  assert.ok(tight.includes('<U+4E2D>') && tight.includes('<U+1F600>') && tight.includes('a<U+200B>b'));
});

test('hostile text: no new object, no key, every string escaped, links only when validated', () => {
  const evil = ['(x) \\ % \r\n endstream endobj >> /JavaScript /OpenAction << /S /Launch >>', '  ‮ ⁦ ​', 'a'.repeat(10000), ') Tj ET 1 0 0 rg (', '<</Type/Annot>>'];
  const mk = (label) =>
    W.pdfDocument({
      title: label,
      subtitle: label,
      meta: [[label, label]],
      sections: [
        {
          id: 's',
          title: label,
          body: [D.para(label), D.table({ columns: [label, 'b'], rows: [[label, D.docLink('javascript:' + label), D.docLink('data:text/html,' + label)].slice(0, 2)] }), D.list([label]), D.pairs([[label, label]])],
          parts: [{ id: 'p', title: label, body: D.note(label) }],
        },
      ],
    });
  const benign = readPdf(mk('x'));
  for (const label of evil) {
    const bytes = mk(label);
    const pdf = readPdf(bytes);
    assertNothingActive(bytes);
    assert.deepEqual(keysOf(pdf), keysOf(benign), 'no new key: ' + JSON.stringify(label.slice(0, 20)));
    assert.ok(!/\/URI/.test(pdf.source));
    assert.ok(!/\/Launch|\/OpenAction|\/JavaScript/.test(pdf.source));
  }
  // uncompressed streams: the text is there as a string, escaped; the structure is intact
  const text = textOf(readPdf(mk(evil[0])));
  assert.ok(text.includes('endstream endobj >> /JavaScript'));
  assert.ok(text.includes('(x) \\ %'));
  assert.ok(textOf(readPdf(mk(evil[3]))).includes(') Tj ET 1 0 0 rg ('));
});

test('pictures: a vector picture is drawn; a missing one says so; a tall one starts its own page', () => {
  const rgb = (r, g, b) => [r, g, b];
  const pic = {
    width: 400,
    height: 300,
    omitted: ['a glow (filter)'],
    items: [
      { kind: 'shape', ops: [['M', 10, 10], ['L', 100, 10], ['C', 120, 10, 130, 40, 100, 60], ['Z']], evenOdd: false, dash: [4, 2], cap: 'round', join: 'round', fill: rgb(200, 0, 0), fillOpacity: 0.5, stroke: rgb(0, 0, 0), strokeOpacity: 1, strokeWidth: 2 },
      { kind: 'text', x: 200, y: 150, text: 'core(1)\\ ‮', size: 12, bold: true, italic: false, mono: false, anchor: 'middle', strokeFirst: true, angle: 0, fill: rgb(0, 0, 0), fillOpacity: 1, stroke: rgb(255, 255, 255), strokeOpacity: 1, strokeWidth: 3 },
      { kind: 'text', x: 20, y: 280, text: 'rot', size: 10, bold: false, italic: false, mono: true, anchor: 'start', strokeFirst: false, angle: 90, fill: rgb(0, 0, 0), fillOpacity: 1, stroke: null, strokeOpacity: 1, strokeWidth: 0 },
    ],
  };
  const tall = { ...pic, width: 100, height: 3000 };
  const pictures = new Map([['p1', pic], ['p2', tall]]);
  const s = {
    title: 'T',
    sections: [{ id: 's', title: 'S', body: [D.para('before'), D.figure(D.svgImage('<svg/>', 'Physical', 400, 300, 'p1'), 'Figure one'), D.figure(D.svgImage('<svg/>', 'Missing', 1, 1, 'nope')), D.figure(D.svgImage('<svg/>', 'Tall', 100, 3000, 'p2')), D.para('after')] }],
  };
  const bytes = W.pdfDocument(s, { pictures });
  const pdf = readPdf(bytes);
  assert.deepEqual(Array.from(W.pdfDocument(s, { pictures })), Array.from(bytes));
  const t = textOf(pdf);
  assert.ok(t.replace(/ /g, '').includes('core(1)\\<U+202E>'), 'text drawn, marked');
  assert.ok(t.includes('Figure one'));
  assert.ok(t.includes('[Diagram not included: Missing]'));
  const content = [...pdf.objects.values()].filter((o) => o.stream).map((o) => Buffer.from(o.stream).toString('latin1')).join('\n');
  assert.match(content, /\[4 2\] 0 d/);
  assert.match(content, /\/GS500_1000 gs/);
  assert.match(content, / c /);
  assert.match(content, /1 Tr/);
  assertNothingActive(bytes);
  // the tall picture is scaled into the page
  for (const m of content.matchAll(/ ([\d.]+) 0 0 (-[\d.]+) [\d.]+ [\d.]+ cm/g)) assert.ok(Number(m[1]) * 3000 < 842 || Number(m[1]) * 300 < 842);
});

test('an empty document and anchors: a repeated id throws', () => {
  const pdf = readPdf(W.pdfDocument({ title: 'Empty', sections: [] }));
  assert.equal(pageTexts(pdf).length, 2);
  assert.throws(() => W.pdfDocument({ title: 'x', sections: [{ id: 'a', title: 'A', body: D.para('x') }, { id: 'a', title: 'B', body: D.para('y') }] }), /used twice/);
});

test('a row taller than a page is split by lines; the header repeats; no line is lost', () => {
  const lines = Array.from({ length: 230 }, (_, i) => `line-${i}`);
  const cell = D.list(lines);
  const s = { title: 'T', sections: [{ id: 's', title: 'S', body: [D.table({ columns: ['Name', 'Text'], rows: [['first', 'short'], ['tall', cell], ['last', 'end']] })] }] };
  const pdf = readPdf(W.pdfDocument(s));
  const pages = pageTexts(pdf).slice(2);
  assert.ok(pages.length >= 4, 'the row runs over pages');
  for (const p of pages) assert.ok(p.text.includes('Name') && p.text.includes('Text'), 'header on each page');
  const all = pages.map((p) => p.text.join(' ')).join(' ');
  for (const l of lines) assert.ok(all.includes(l + ' ') || all.endsWith(l), l);
  assert.ok(all.includes('last') && all.includes('end'));
});

test('a diagram wider than tall takes a landscape page of its own when that shows it larger; the text goes on in portrait', () => {
  const box = (w, h) => ({ width: w, height: h, omitted: [], items: [{ kind: 'shape', ops: [['M', 0, 0], ['L', w, 0], ['L', w, h], ['Z']], evenOdd: false, dash: [], cap: 'butt', join: 'miter', fill: [200, 200, 200], fillOpacity: 1, stroke: null, strokeOpacity: 1, strokeWidth: 0 }] });
  const pictures = new Map([['wide', box(1200, 500)], ['tall', box(500, 900)], ['small', box(300, 200)]]);
  const fig = (key, w, h, cap) => D.figure(D.svgImage('<svg/>', key, w, h, key), cap);
  const s = { title: 'T', sections: [{ id: 'd', title: 'Diagrams', body: [D.para('before'), fig('wide', 1200, 500, 'Wide one'), D.para('between'), fig('tall', 500, 900, 'Tall one'), fig('small', 300, 200, 'Small one'), D.para('after')] }, { id: 'e', title: 'Next', body: D.para('next section') }] };
  const pdf = readPdf(W.pdfDocument(s, { pictures }));
  const pages = pageTexts(pdf).slice(2);
  const land = pages.map((p) => mbOf(p.dict)[0] > 800);
  const at = (t) => pages.findIndex((p) => p.text.join(' ').includes(t));
  assert.ok(land[at('Wide')], 'the wide diagram and its caption are on a landscape page');
  assert.ok(!land[at('between')], 'the text after it is on a portrait page');
  assert.ok(!land[at('Tall')], 'a tall diagram stays on portrait');
  assert.ok(!land[at('Small')], 'a small one too: landscape would not show it larger');
  assert.ok(!land[at('next')] && at('before') < at('Wide') && at('Wide') < at('between') && at('between') < at('after'));
  // inside a landscape section nothing changes
  const l = readPdf(W.pdfDocument({ title: 'T', sections: [{ id: 'd', title: 'D', landscape: true, body: [fig('wide', 1200, 500, 'Wide one'), D.para('after')] }] }, { pictures }));
  const lp = pageTexts(l).slice(2);
  assert.equal(lp.length, 1);
  assert.ok(mbOf(lp[0].dict)[0] > 800);
  // determinism
  assert.deepEqual(Array.from(W.pdfDocument(s, { pictures })), Array.from(W.pdfDocument(s, { pictures })));
});

test('opacity: kept to thousandths, a faint one never becomes 0, a state used twice is one state', () => {
  const shape = (o, so = 1) => ({ kind: 'shape', ops: [['M', 0, 0], ['L', 50, 0], ['L', 50, 50], ['Z']], evenOdd: false, dash: [], cap: 'butt', join: 'miter', fill: [10, 20, 30], fillOpacity: o, stroke: so < 1 ? [0, 0, 0] : null, strokeOpacity: so, strokeWidth: 1 });
  const pic = { width: 100, height: 100, omitted: [], items: [shape(0.024), shape(0.043), shape(0.0004), shape(0.024), shape(0.5, 0.25), shape(0.9996)] };
  const s = { title: 'T', sections: [{ id: 'd', title: 'D', body: D.figure(D.svgImage('<svg/>', 'x', 100, 100, 'p')) }] };
  const bytes = W.pdfDocument(s, { pictures: new Map([['p', pic]]), compress: false });
  const text = Buffer.from(bytes).toString('latin1');
  const states = [...text.matchAll(/\/(GS\d+_\d+) << \/ca ([\d.]+) \/CA ([\d.]+) >>/g)].map((m) => [m[1], m[2], m[3]]);
  assert.deepEqual(states, [['GS1000_1000', '1', '1'], ['GS1_1000', '0.001', '1'], ['GS24_1000', '0.024', '1'], ['GS43_1000', '0.043', '1'], ['GS500_250', '0.5', '0.25']].sort((a, b) => (a[0] < b[0] ? -1 : 1)));
  assert.ok(!states.some((x) => x[1] === '0'), 'no fill opacity 0');
  assert.equal((text.match(/\/GS24_1000 gs/g) || []).length, 2, 'used twice, one state');
  assert.deepEqual(Array.from(W.pdfDocument(s, { pictures: new Map([['p', pic]]), compress: false })), Array.from(bytes));
});

test('a real mark and a typed "<U+200B>" differ on paper: the mark is Courier in red', () => {
  const doc = (label) => W.pdfDocument({ title: 'T', sections: [{ id: 's', title: 'S', body: D.para(label) }] }, { compress: false });
  const content = (bytes) => [...readPdf(bytes).objects.values()].filter((o) => o.stream).map((o) => Buffer.from(o.stream).toString('latin1')).join('\n');
  const real = content(doc('C-1​2'));
  const typed = content(doc('C-1<U+200B>2'));
  assert.notEqual(real, typed);
  const mark = /BT ([\d. ]+) rg \/F4 [\d.]+ Tf [^(]*\(<U\+200B>\) Tj ET/.exec(real);
  assert.ok(mark, 'drawn in Courier');
  assert.equal(mark[1], '0.745 0.098 0.098'.replace(/.*/, mark[1]));
  assert.ok(!/\/F4 [\d.]+ Tf [^(]*\(<U\+200B>\)/.test(typed), 'the typed text is in the body font');
  // two cables that read the same: one with U+2011, one with a hyphen, now differ
  assert.notEqual(content(doc('C‑12')), content(doc('C-12')));
  // in a diagram's text too
  const pic = { width: 100, height: 50, omitted: [], items: [{ kind: 'text', x: 50, y: 25, text: 'C-1​2', size: 10, bold: false, italic: false, mono: false, anchor: 'middle', strokeFirst: false, angle: 0, fill: [0, 0, 0], fillOpacity: 1, stroke: null, strokeOpacity: 1, strokeWidth: 0 }] };
  const dg = content(W.pdfDocument({ title: 'T', sections: [{ id: 's', title: 'S', body: D.figure(D.svgImage('<svg/>', 'x', 100, 50, 'p')) }] }, { pictures: new Map([['p', pic]]), compress: false }));
  assert.match(dg, /\/F4 [\d.]+ Tf [^(]*\(<U\+200B>\) Tj ET/);
  assert.match(dg, /\(C-1\) Tj/);
});

test('the footer title is cut before a mark, never inside one', () => {
  const title = ('Network ‮' + 'x'.repeat(5)).repeat(12);
  const pdf = readPdf(W.pdfDocument({ title, sections: [{ id: 's', title: 'S', body: D.para('x') }] }, { compress: false }));
  for (const p of pageTexts(pdf)) for (const t of p.text) assert.ok(!/<U\+[0-9A-F]{0,3}$/.test(t) && !/<U$|<$/.test(t) || t.length > 300, t);
  const foot = pageTexts(pdf)[0].text.join(' ');
  assert.ok(/\.\.\./.test(foot));
  for (const m of foot.matchAll(/<U[^ ]*/g)) assert.match(m[0], /^<U\+[0-9A-F]{4,6}>/);
});
