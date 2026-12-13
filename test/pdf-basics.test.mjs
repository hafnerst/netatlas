// The PDF writer's foundations (model/pdf-file.ts, pdf-fonts.ts, pdf-text.ts): numbers, strings, names, the
// object table with exact offsets, font widths, WinAnsi with marks, and line breaking that never loses a character.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load } from './helpers.mjs';
import { readPdf } from './pdf-reader.mjs';

const F = load('model/pdf-file.js');
const T = load('model/pdf-text.js');
const FN = load('model/pdf-fonts.js');

test('numbers: fixed decimals, no exponent, no -0, never NaN', () => {
  assert.equal(F.num(0), '0');
  assert.equal(F.num(-0), '0');
  assert.equal(F.num(-0.0001), '0');
  assert.equal(F.num(1e-7), '0');
  assert.equal(F.num(1e21), '1000000000000000');
  assert.equal(F.num(12.5), '12.5');
  assert.equal(F.num(12.34567), '12.346');
  assert.equal(F.num(-3.1), '-3.1');
  assert.equal(F.num(2, 0), '2');
  assert.equal(F.num(NaN), '0');
  assert.equal(F.num(Infinity), '0');
  assert.equal(F.num(0.9996), '1');
});

test('literal strings escape \\ ( ) CR LF and every non-ASCII byte', () => {
  assert.equal(F.pdfString('a(b)c\\d\r\ne'), '(a\\(b\\)c\\\\d\\r\\ne)');
  assert.equal(F.pdfString('\x00\xe9\x7f'), '(\\000\\351\\177)');
  assert.equal(F.pdfString('endstream endobj >> /JavaScript'), '(endstream endobj >> /JavaScript)');
});

test('names escape delimiters, spaces, # and non-ASCII', () => {
  assert.equal(F.pdfName('A B'), '/A#20B');
  assert.equal(F.pdfName('a/b#c(d)'), '/a#2Fb#23c#28d#29');
  assert.equal(F.pdfName('é'), '/#C3#A9');
});

test('text strings are UTF-16BE with a BOM; lone surrogates become U+FFFD', () => {
  assert.equal(F.pdfTextString('A→'), '<FEFF00412192>');
  assert.equal(F.pdfTextString('\u{1F600}'), '<FEFFD83DDE00>');
  assert.equal(F.pdfTextString('\ud800x'), '<FEFFFFFD0078>');
});

test('file: header, exact offsets, xref, trailer, /ID only from a fingerprint, reserved objects', () => {
  const f = new F.PdfFile();
  const root = f.reserve();
  const pages = f.add('<< /Type /Pages /Kids [] /Count 0 >>');
  f.set(root, `<< /Type /Catalog /Pages ${pages} 0 R >>`);
  f.addStream('', new Uint8Array([1, 2, 3, 0x65, 0x6e, 0x64, 0x6f, 0x62, 0x6a]));
  const bytes = f.build(root, undefined, 'abcd');
  const pdf = readPdf(bytes);
  assert.equal(pdf.size, 4);
  assert.match(pdf.trailer, /\/ID \[<abcd> <abcd>\]/);
  assert.equal(pdf.objects.get(3).stream.length, 9);
  assert.deepEqual(Array.from(f.build(root, undefined, 'abcd')), Array.from(bytes), 'same bytes');
  assert.ok(!/\/ID/.test(readPdf(f.build(root)).trailer));
  assert.ok(!/\/(CreationDate|ModDate)/.test(Buffer.from(bytes).toString('latin1')));
  const g = new F.PdfFile();
  g.reserve();
  assert.throws(() => g.build(1), /never set/);
  assert.throws(() => new F.PdfFile().add('<< /T (é) >>'), /ASCII/);
});

test('font widths: known strings (Adobe AFM)', () => {
  const w = (s, f) => FN.textWidth(T.toWinAnsi(s), f, 1000);
  assert.equal(w('Hello', 'regular'), 722 + 556 + 222 + 222 + 556);
  assert.equal(w('Hello', 'bold'), 722 + 556 + 278 + 278 + 611);
  assert.equal(w(' ', 'regular'), 278);
  assert.equal(w('W', 'regular'), 944);
  assert.equal(w('iii', 'mono'), 1800);
  assert.equal(w('–', 'regular'), 556, 'en dash');
  assert.equal(w('—', 'regular'), 1000, 'em dash');
  assert.equal(w('é', 'regular'), 556);
  assert.equal(FN.textWidth('Hello', 'regular', 10), 22.78);
});

test('WinAnsi: typography stand-ins, WinAnsi punctuation, marks for the rest', () => {
  assert.equal(T.toWinAnsi('a → b › c ≤ d'), 'a -> b > c <= d');
  assert.equal(T.toWinAnsi('“q” € …'), '\x93q\x94 \x80 \x85');
  assert.equal(T.fromWinAnsi(T.toWinAnsi('“q” € …')), '“q” € …');
  assert.equal(T.toWinAnsi('C-‮12'), 'C-<U+202E>12');
  assert.equal(T.toWinAnsi('a​b'), 'a<U+200B>b');
  assert.equal(T.toWinAnsi('\u{1F600}'), '<U+1F600>');
  assert.equal(T.toWinAnsi('中'), '<U+4E2D>');
  assert.equal(T.toWinAnsi('a\tb'), 'a b');
  assert.equal(T.toWinAnsi('a\r\nb\rc'), 'a\nb\nc');
  assert.equal(T.toWinAnsi(' '), '<U+2028>');
  for (const ch of T.toWinAnsi('x\u0000\u0081\u007f\ud800')) assert.ok(ch.charCodeAt(0) < 256);
  assert.ok(!/[\x00-\x09\x0b-\x1f\x7f\x81\x8d\x8f\x90\x9d]/.test(T.toWinAnsi('x\u0000\u0081\u007f\u008d')));
});

const strip = (a) => a.join('').replace(/ /g, '');

test('line breaking: at spaces, long tokens broken, no character lost, never wider than the line', () => {
  const size = 10;
  const width = 100;
  const cases = [
    'The quick brown fox jumps over the lazy dog and keeps running',
    '2001:0db8:85a3:0000:0000:8a2e:0370:7334/128 fe80::1 10.0.0.1/24',
    'a'.repeat(300),
    'W'.repeat(40) + ' x ' + 'i'.repeat(200),
    'very/long/path/with/separators/and-dashes-and_underscores.and.dots.more.more.more',
    '  leading and trailing  ',
    'one\n\ntwo\nthree',
    '',
  ];
  for (const raw of cases) {
    const codes = T.toWinAnsi(raw);
    const lines = T.wrapLines(codes, 'regular', size, width);
    assert.ok(lines.length >= 1);
    assert.equal(strip(lines), codes.replace(/[ \n]/g, ''), 'no character lost: ' + raw.slice(0, 20));
    for (const l of lines) assert.ok(FN.textWidth(l, 'regular', size) <= width + 1e-9, 'fits: ' + JSON.stringify(l));
  }
  assert.deepEqual(T.wrapLines('a b', 'regular', 10, 100), ['a b']);
  assert.deepEqual(T.wrapLines('', 'regular', 10, 100), ['']);
  assert.deepEqual(T.wrapLines('one\n\ntwo', 'regular', 10, 100), ['one', '', 'two']);
  // a break after a separator
  const l = T.wrapLines('aaaa/bbbb/cccc/dddd', 'mono', 10, 6 * 11);
  assert.ok(l.every((x) => x.length <= 11) && l[0].endsWith('/'), JSON.stringify(l));
  // a single character wider than the line still makes progress
  assert.deepEqual(T.wrapLines('WWW', 'regular', 10, 3), ['W', 'W', 'W']);
});

import { inflateSync } from 'node:zlib';
const Z = load('model/pdf-deflate.js');

test('deflate: every input inflates back with node:zlib, deterministic, and text shrinks', () => {
  const rnd = (n) => {
    let x = 12345;
    return Uint8Array.from({ length: n }, () => ((x = (x * 1103515245 + 12345) & 0x7fffffff) >> 16) & 255);
  };
  const text = Buffer.from('BT /F1 10 Tf 72 700 Td (Hello world) Tj ET\n'.repeat(500));
  const inputs = [new Uint8Array(0), Uint8Array.of(7), Buffer.from('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'), text, rnd(5000), Buffer.concat([rnd(3000), text, rnd(100)]), new Uint8Array(70000)];
  for (const d of inputs) {
    const z = Z.zlibCompress(new Uint8Array(d));
    assert.deepEqual(new Uint8Array(inflateSync(z)), new Uint8Array(d));
    assert.deepEqual(Z.zlibCompress(new Uint8Array(d)), z);
  }
  assert.ok(Z.zlibCompress(new Uint8Array(text)).length < text.length / 10);
});

test('marks are runs of their own; U+2010 and U+2011 print as marks, U+2212 as a minus', () => {
  const runs = T.toWinAnsiRuns('a​b<U+200B>c中');
  assert.deepEqual(runs, [{ text: 'a', mark: false }, { text: '<U+200B>', mark: true }, { text: 'b<U+200B>c', mark: false }, { text: '<U+4E2D>', mark: true }]);
  assert.equal(T.toWinAnsi('C‐12 C‑12 C−12'), 'C<U+2010>12 C<U+2011>12 C-12');
  assert.deepEqual(T.toWinAnsiRuns('‑').map((r) => r.mark), [true]);
  // a typed ⟨ is a plain character
  assert.deepEqual(T.toWinAnsiRuns('⟨x⟩').map((r) => r.mark), [false]);
});

test('a cut never ends inside a mark; a mark is never split by line breaking', () => {
  const word = 'ab<U+202E>cd';
  const w = (s) => FN.textWidth(s, 'mono', 10);
  for (let room = 0; room <= w(word) + 1; room += 3) {
    const cut = T.cutAt(word, 'mono', 10, room, false);
    assert.ok(![3, 4, 5, 6, 7, 8, 9].includes(cut) || cut === 2 || cut >= 10, `cut ${cut} at room ${room}`);
    assert.ok(cut === 0 || cut === 1 || cut === 2 || cut >= 10, String(cut));
  }
  for (const width of [20, 30, 40, 55, 70]) {
    const lines = T.wrapLines('x<U+202E>y'.repeat(6) + ' <U+1F600>' + 'z'.repeat(9), 'mono', 10, width);
    const joined = lines.join('');
    assert.equal(joined.replace(/ /g, ''), ('x<U+202E>y'.repeat(6) + '<U+1F600>' + 'z'.repeat(9)));
    for (const l of lines) assert.ok(!/<U[^>]*$/.test(l) && !/^[^<]*>/.test(l.replace(/<U\+[0-9A-F]+>/g, '')), JSON.stringify(l));
  }
});

test('line breaking of long unbroken text is linear', () => {
  const t0 = Date.now();
  const lines = T.wrapLines('a'.repeat(200000), 'regular', 10, 100);
  assert.ok(lines.length > 1000);
  assert.equal(lines.join('').length, 200000);
  assert.ok(Date.now() - t0 < 1500, 'took ' + (Date.now() - t0) + ' ms');
});
