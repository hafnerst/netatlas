// A small structural reader for the PDFs the writer makes (Node only, no library): follows startxref and the
// cross-reference table, checks every offset, splits objects and streams, inflates FlateDecode streams with
// node:zlib, and pulls the text out of content streams (Tj / TJ). For tests; never shipped.
import { inflateSync } from 'node:zlib';

const latin1 = (u8, a = 0, b = u8.length) => Buffer.from(u8.buffer, u8.byteOffset + a, b - a).toString('latin1');

/** A literal string's bytes as a latin1 string; `i` points at "(". Returns [string, index after ")"]. */
export function readLiteral(s, i) {
  let depth = 0;
  let out = '';
  for (; i < s.length; i++) {
    const c = s[i];
    if (c === '\\') {
      const n = s[++i];
      if (n === 'n') out += '\n';
      else if (n === 'r') out += '\r';
      else if (n === 't') out += '\t';
      else if (n === 'b') out += '\b';
      else if (n === 'f') out += '\f';
      else if (/[0-7]/.test(n)) {
        let o = n;
        while (o.length < 3 && /[0-7]/.test(s[i + 1])) o += s[++i];
        out += String.fromCharCode(parseInt(o, 8) & 255);
      } else if (n === '\n') {
        /* line continuation */
      } else out += n;
    } else if (c === '(') {
      if (depth++ > 0) out += c;
    } else if (c === ')') {
      if (--depth === 0) return [out, i + 1];
      out += c;
    } else out += c;
  }
  throw new Error('unterminated string');
}

/** Read a PDF: { objects: Map(n -> {dict: text, stream?: Uint8Array (decoded)}), trailer, size, text(page) }. */
export function readPdf(u8) {
  const s = latin1(u8);
  if (!s.startsWith('%PDF-1.7\n')) throw new Error('no header');
  if (!s.endsWith('%%EOF\n')) throw new Error('no EOF marker');
  const sx = /startxref\n(\d+)\n%%EOF\n$/.exec(s);
  if (!sx) throw new Error('no startxref');
  const xrefAt = Number(sx[1]);
  if (s.slice(xrefAt, xrefAt + 5) !== 'xref\n') throw new Error('startxref does not point at xref');
  const m = /^xref\n0 (\d+)\n/.exec(s.slice(xrefAt));
  const count = Number(m[1]);
  let p = xrefAt + m[0].length;
  const offsets = [];
  for (let i = 0; i < count; i++, p += 20) {
    const line = s.slice(p, p + 20);
    if (!/^\d{10} \d{5} [nf] \n$/.test(line)) throw new Error('bad xref entry ' + i + ': ' + JSON.stringify(line));
    offsets.push([Number(line.slice(0, 10)), line[17]]);
  }
  if (offsets[0][1] !== 'f') throw new Error('entry 0 must be free');
  const tr = /^trailer\n<< (.*?) >>\nstartxref/s.exec(s.slice(p));
  if (!tr) throw new Error('no trailer after xref');
  const trailer = tr[1];
  if (Number(/\/Size (\d+)/.exec(trailer)[1]) !== count) throw new Error('trailer /Size differs from xref count');
  const objects = new Map();
  for (let n = 1; n < count; n++) {
    const [off, kind] = offsets[n];
    if (kind !== 'n') throw new Error('object ' + n + ' is free');
    const head = `${n} 0 obj\n`;
    if (s.slice(off, off + head.length) !== head) throw new Error('offset of object ' + n + ' is wrong');
    const end = s.indexOf('\nendobj\n', off);
    // a stream's data may hold "endobj": find the object's end by /Length when it is a stream
    let body = s.slice(off + head.length);
    let stream;
    let dict;
    const sm = /^<< (.*?) \/Length (\d+) >>\nstream\n/s.exec(body);
    if (sm) {
      const len = Number(sm[2]);
      const start = off + head.length + sm[0].length;
      if (s.slice(start + len, start + len + '\nendstream\nendobj\n'.length) !== '\nendstream\nendobj\n') throw new Error('stream of object ' + n + ' has a wrong /Length');
      let data = u8.subarray(start, start + len);
      if (/\/Filter \/FlateDecode/.test(sm[1])) data = new Uint8Array(inflateSync(data));
      stream = data;
      dict = sm[1];
    } else {
      dict = s.slice(off + head.length, end);
    }
    objects.set(n, { dict, stream });
  }
  return { objects, trailer, size: count, source: s };
}

/** The text a content stream shows: one entry per Tj / TJ, decoded as Windows-1252 (the WinAnsi the writer uses). */
export function contentText(stream) {
  const s = latin1(stream);
  const out = [];
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '(') {
      const [str, j] = readLiteral(s, i);
      i = j - 1;
      const rest = s.slice(j, j + 6);
      if (/^\s*Tj/.test(rest)) out.push(Buffer.from(str, 'latin1').toString('latin1'));
    }
  }
  return out;
}

/** All pages' text: the content streams referenced by /Contents of every /Type /Page object, in object order. */
export function pageTexts(pdf) {
  const pages = [];
  for (const [n, o] of pdf.objects) {
    if (!/\/Type \/Page\b(?!s)/.test(o.dict)) continue;
    const c = /\/Contents (\d+) 0 R/.exec(o.dict);
    const stream = c ? pdf.objects.get(Number(c[1])).stream : undefined;
    pages.push({ n, dict: o.dict, text: stream ? contentText(stream) : [] });
  }
  return pages;
}
