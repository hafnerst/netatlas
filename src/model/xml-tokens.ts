/**
 * A small XML reader for the parts of a workbook (OOXML), which are
 * untrusted input. It is not a general XML parser: it reads elements,
 * attributes, text, character references and CDATA, and reports them to a
 * handler as it goes (no tree is built).
 *
 *  - It refuses a document type declaration and every entity but the five
 *    predefined ones and character references: OOXML has none, and they
 *    are how entity bombs and external entities get in.
 *  - It is linear in the input: one pass with indexOf, no regex over
 *    unbounded text; depth, attributes and names are capped.
 *  - Element and attribute names are reported by their local name (the
 *    part after a namespace prefix), which is what OOXML readers match on.
 *
 * DOM-free (the model layer is tested in Node; DOMParser reports errors
 * in-band and differs by browser).
 */

export interface XmlHandler {
  open(name: string, attrs: Map<string, string>, selfClosing: boolean): void;
  close(name: string): void;
  text(text: string): void;
}

export const XML_MAX_DEPTH = 64;
const MAX_ATTRS = 64;
const MAX_NAME = 256;

export class XmlError extends Error {}

const localName = (n: string): string => {
  const i = n.indexOf(':');
  return i < 0 ? n : n.slice(i + 1);
};

const isNameChar = (c: number): boolean =>
  (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || (c >= 0x30 && c <= 0x39) || c === 0x5f || c === 0x3a || c === 0x2d || c === 0x2e || c > 0x7f;

const isSpace = (c: number): boolean => c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d;

/** `s` with its entity and character references replaced; throws on any other entity. */
export function xmlUnescape(s: string): string {
  let i = s.indexOf('&');
  if (i < 0) return s;
  let out = '';
  let from = 0;
  while (i >= 0) {
    const end = s.indexOf(';', i);
    if (end < 0 || end - i > 12) throw new XmlError('an "&" that starts no reference');
    const ref = s.slice(i + 1, end);
    let ch: string;
    if (ref === 'lt') ch = '<';
    else if (ref === 'gt') ch = '>';
    else if (ref === 'amp') ch = '&';
    else if (ref === 'quot') ch = '"';
    else if (ref === 'apos') ch = "'";
    else if (ref[0] === '#') {
      const hex = ref[1] === 'x' || ref[1] === 'X';
      const digits = hex ? ref.slice(2) : ref.slice(1);
      if (!digits || !(hex ? /^[0-9A-Fa-f]+$/ : /^[0-9]+$/).test(digits)) throw new XmlError('a bad character reference');
      const cp = parseInt(digits, hex ? 16 : 10);
      if (cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff) || (cp < 0x20 && cp !== 9 && cp !== 10 && cp !== 13) || cp === 0xfffe || cp === 0xffff) throw new XmlError('a character reference to a character XML cannot hold');
      ch = String.fromCodePoint(cp);
    } else throw new XmlError('an entity other than the five XML ones');
    out += s.slice(from, i) + ch;
    from = end + 1;
    i = s.indexOf('&', from);
  }
  return out + s.slice(from);
}

/** Read `xml`, calling `h` for each element, end tag and text; throws XmlError on anything it refuses. */
export function readXml(xml: string, h: XmlHandler): void {
  const stack: string[] = [];
  let i = 0;
  const n = xml.length;
  if (xml.charCodeAt(0) === 0xfeff) i = 1;
  let rootSeen = false;
  while (i < n) {
    const lt = xml.indexOf('<', i);
    const textEnd = lt < 0 ? n : lt;
    if (textEnd > i) {
      const raw = xml.slice(i, textEnd);
      if (stack.length) h.text(xmlUnescape(raw));
      else if (!/^[ \t\r\n]*$/.test(raw)) throw new XmlError('text outside the root element');
    }
    if (lt < 0) break;
    i = lt;
    if (xml.startsWith('<?', i)) {
      const e = xml.indexOf('?>', i + 2);
      if (e < 0) throw new XmlError('an unterminated processing instruction');
      i = e + 2;
      continue;
    }
    if (xml.startsWith('<!--', i)) {
      const e = xml.indexOf('-->', i + 4);
      if (e < 0) throw new XmlError('an unterminated comment');
      i = e + 3;
      continue;
    }
    if (xml.startsWith('<![CDATA[', i)) {
      const e = xml.indexOf(']]>', i + 9);
      if (e < 0) throw new XmlError('an unterminated CDATA section');
      if (!stack.length) throw new XmlError('text outside the root element');
      h.text(xml.slice(i + 9, e));
      i = e + 3;
      continue;
    }
    if (xml.startsWith('<!', i)) throw new XmlError('a document type or entity declaration (a workbook never has one)');
    if (xml.charCodeAt(i + 1) === 0x2f) {
      // an end tag
      let j = i + 2;
      while (j < n && isNameChar(xml.charCodeAt(j))) j++;
      const name = xml.slice(i + 2, j);
      while (j < n && isSpace(xml.charCodeAt(j))) j++;
      if (xml.charCodeAt(j) !== 0x3e) throw new XmlError('a malformed end tag');
      const open = stack.pop();
      if (open !== name) throw new XmlError('an end tag that does not match its element');
      h.close(localName(name));
      i = j + 1;
      continue;
    }
    // a start tag
    let j = i + 1;
    while (j < n && isNameChar(xml.charCodeAt(j))) j++;
    const name = xml.slice(i + 1, j);
    if (!name || name.length > MAX_NAME) throw new XmlError('a malformed tag');
    if (!stack.length && rootSeen) throw new XmlError('a second root element');
    const attrs = new Map<string, string>();
    let self = false;
    for (;;) {
      while (j < n && isSpace(xml.charCodeAt(j))) j++;
      const c = xml.charCodeAt(j);
      if (c === 0x3e) {
        j++;
        break;
      }
      if (c === 0x2f && xml.charCodeAt(j + 1) === 0x3e) {
        self = true;
        j += 2;
        break;
      }
      const a0 = j;
      while (j < n && isNameChar(xml.charCodeAt(j))) j++;
      const an = xml.slice(a0, j);
      if (!an || an.length > MAX_NAME) throw new XmlError('a malformed attribute');
      while (j < n && isSpace(xml.charCodeAt(j))) j++;
      if (xml.charCodeAt(j) !== 0x3d) throw new XmlError('an attribute without a value');
      j++;
      while (j < n && isSpace(xml.charCodeAt(j))) j++;
      const q = xml.charCodeAt(j);
      if (q !== 0x22 && q !== 0x27) throw new XmlError('an attribute value without quotes');
      const e = xml.indexOf(q === 0x22 ? '"' : "'", j + 1);
      if (e < 0) throw new XmlError('an unterminated attribute value');
      const v = xml.slice(j + 1, e);
      if (v.indexOf('<') >= 0) throw new XmlError('a "<" in an attribute value');
      if (attrs.size >= MAX_ATTRS) throw new XmlError('too many attributes');
      const key = localName(an);
      // xmlns declarations are not data; a repeated local name keeps the first (OOXML has none)
      if (an !== 'xmlns' && an.slice(0, 6) !== 'xmlns:' && !attrs.has(key)) attrs.set(key, xmlUnescape(v));
      j = e + 1;
    }
    if (stack.length >= XML_MAX_DEPTH) throw new XmlError(`elements nested deeper than ${XML_MAX_DEPTH}`);
    rootSeen = true;
    h.open(localName(name), attrs, self);
    if (self) h.close(localName(name));
    else stack.push(name);
    i = j;
  }
  if (stack.length) throw new XmlError('the document ends inside an element');
  if (!rootSeen) throw new XmlError('no root element');
}
