/**
 * The PDF object writer: objects, the cross-reference table with exact byte
 * offsets, the trailer. DOM-free, no library. Deterministic: objects are
 * numbered in the order they are added, no date, no random ID (an /ID only
 * from a fingerprint the caller gives).
 *
 * Everything written is ASCII except the header's binary comment and
 * (compressed) stream data. Strings are escaped here, so model text can't
 * end a string, open an object or add a key: a literal string escapes
 * "\", "(", ")" and every byte outside 32-126 (as \ddd); a name escapes
 * every byte outside "!"-"~" and the delimiters (as #xx); a text string
 * (the outline, /Info) is UTF-16BE with a byte order mark, as hex.
 */

/** A number as PDF writes it: fixed decimals (at most `decimals`), no exponent, no "-0", never NaN or Infinity (those are 0), clamped to ±1e15. */
export function num(n: number, decimals = 3): string {
  if (!Number.isFinite(n)) return '0';
  // never an exponent: a page has no use for more than 15 digits
  if (n > 1e15) n = 1e15;
  else if (n < -1e15) n = -1e15;
  const f = Math.pow(10, decimals);
  const r = Math.round(Math.abs(n) * f);
  if (r === 0) return '0';
  const whole = Math.floor(r / f);
  const frac = r - whole * f;
  let s = String(whole);
  if (frac) s += '.' + String(frac).padStart(decimals, '0').replace(/0+$/, '');
  return (n < 0 ? '-' : '') + s;
}

/** A literal string "(…)" of bytes (a string of char codes 0-255). */
export function pdfString(codes: string): string {
  let out = '(';
  for (let i = 0; i < codes.length; i++) {
    const c = codes.charCodeAt(i) & 0xff;
    if (c === 0x5c) out += '\\\\';
    else if (c === 0x28) out += '\\(';
    else if (c === 0x29) out += '\\)';
    else if (c === 0x0a) out += '\\n';
    else if (c === 0x0d) out += '\\r';
    else if (c < 32 || c > 126) out += '\\' + c.toString(8).padStart(3, '0');
    else out += String.fromCharCode(c);
  }
  return out + ')';
}

/** A name "/…": bytes outside "!"-"~", "#" and the delimiters as #xx (UTF-8 for text beyond ASCII). */
export function pdfName(s: string): string {
  let out = '/';
  for (const b of utf8(s)) {
    const ch = String.fromCharCode(b);
    out += b < 33 || b > 126 || '#()<>[]{}/%'.indexOf(ch) >= 0 ? '#' + b.toString(16).toUpperCase().padStart(2, '0') : ch;
  }
  return out;
}

/** A text string as UTF-16BE with a byte order mark, hex-encoded: "<FEFF…>". A lone surrogate is U+FFFD. */
export function pdfTextString(s: string): string {
  let hex = 'FEFF';
  for (let i = 0; i < s.length; i++) {
    let c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const d = s.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) {
        hex += c.toString(16).toUpperCase().padStart(4, '0');
        c = d;
        i++;
      } else c = 0xfffd;
    } else if (c >= 0xdc00 && c <= 0xdfff) c = 0xfffd;
    hex += c.toString(16).toUpperCase().padStart(4, '0');
  }
  return '<' + hex + '>';
}

function utf8(s: string): number[] {
  const out: number[] = [];
  for (const ch of s) {
    let cp = ch.codePointAt(0) as number;
    if (cp >= 0xd800 && cp <= 0xdfff) cp = 0xfffd;
    if (cp < 0x80) out.push(cp);
    else if (cp < 0x800) out.push(0xc0 | (cp >> 6), 0x80 | (cp & 63));
    else if (cp < 0x10000) out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
    else out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 63), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
  }
  return out;
}

const ASCII = /^[\x09\x0a\x0d\x20-\x7e]*$/;

/**
 * A PDF file under construction. `reserve()` gives the number of an object
 * whose body comes later (a page that links to a page after it); every
 * reserved object must be set before `build`.
 */
export class PdfFile {
  private bodies: Array<Uint8Array | string | null> = [];

  /** Add an object (its body, without "n 0 obj"); returns its number. */
  add(body: string): number {
    this.bodies.push(this.checked(body));
    return this.bodies.length;
  }

  /** Reserve an object number. */
  reserve(): number {
    this.bodies.push(null);
    return this.bodies.length;
  }

  /** Set a reserved object's body. */
  set(n: number, body: string): void {
    if (n < 1 || n > this.bodies.length || this.bodies[n - 1] !== null) throw new Error('pdf: object ' + n + ' is not reserved');
    this.bodies[n - 1] = this.checked(body);
  }

  /** A stream object: `dict` is the dictionary's entries without "<<" ">>" (no /Length), `data` its bytes. Returns its number (or sets `n`). */
  addStream(dict: string, data: Uint8Array, n?: number): number {
    const head = '<< ' + this.checked(dict) + ' /Length ' + data.length + ' >>\nstream\n';
    const tail = '\nendstream';
    const bytes = new Uint8Array(head.length + data.length + tail.length);
    for (let i = 0; i < head.length; i++) bytes[i] = head.charCodeAt(i);
    bytes.set(data, head.length);
    for (let i = 0; i < tail.length; i++) bytes[head.length + data.length + i] = tail.charCodeAt(i);
    if (n === undefined) {
      this.bodies.push(bytes);
      return this.bodies.length;
    }
    if (n < 1 || n > this.bodies.length || this.bodies[n - 1] !== null) throw new Error('pdf: object ' + n + ' is not reserved');
    this.bodies[n - 1] = bytes;
    return n;
  }

  private checked(body: string): string {
    if (!ASCII.test(body)) throw new Error('pdf: an object body must be ASCII (escape strings with pdfString / pdfTextString)');
    return body;
  }

  get count(): number {
    return this.bodies.length;
  }

  /**
   * The file: header, the objects, the xref table, the trailer. `root` is the
   * catalog's number, `info` the info dictionary's; `id` (hex digits, even
   * length, from a fingerprint) becomes the file /ID, none: no /ID.
   */
  build(root: number, info?: number, id?: string): Uint8Array {
    const chunks: Array<Uint8Array | string> = [];
    let length = 0;
    const push = (c: Uint8Array | string): void => {
      chunks.push(c);
      length += c.length;
    };
    push('%PDF-1.7\n');
    push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
    const offsets: number[] = [];
    for (let i = 0; i < this.bodies.length; i++) {
      const b = this.bodies[i];
      if (b === null) throw new Error('pdf: object ' + (i + 1) + ' was reserved and never set');
      offsets.push(length);
      push(i + 1 + ' 0 obj\n');
      push(b);
      push('\nendobj\n');
    }
    const xref = length;
    let x = 'xref\n0 ' + (this.bodies.length + 1) + '\n0000000000 65535 f \n';
    for (const o of offsets) x += String(o).padStart(10, '0') + ' 00000 n \n';
    push(x);
    let t = 'trailer\n<< /Size ' + (this.bodies.length + 1) + ' /Root ' + root + ' 0 R';
    if (info !== undefined) t += ' /Info ' + info + ' 0 R';
    if (id !== undefined && /^([0-9a-fA-F]{2})+$/.test(id)) t += ' /ID [<' + id + '> <' + id + '>]';
    t += ' >>\nstartxref\n' + xref + '\n%%EOF\n';
    push(t);
    const out = new Uint8Array(length);
    let p = 0;
    for (const c of chunks) {
      if (typeof c === 'string') for (let i = 0; i < c.length; i++) out[p++] = c.charCodeAt(i);
      else {
        out.set(c, p);
        p += c.length;
      }
    }
    return out;
  }
}
