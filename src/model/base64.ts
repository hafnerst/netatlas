/**
 * Base64 of text as UTF-8 bytes, DOM-free and the same everywhere (btoa
 * takes only Latin-1): for images embedded as data: URIs in exported files
 * (draw.io's swatches, the design report's diagrams).
 */

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Base64 of a string's UTF-8 bytes. */
export function base64(text: string): string {
  let s = '';
  for (const ch of text) {
    const c = ch.codePointAt(0) as number;
    if (c < 0x80) s += String.fromCharCode(c);
    else if (c < 0x800) s += String.fromCharCode(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) s += String.fromCharCode(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else s += String.fromCharCode(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  let out = '';
  for (let i = 0; i < s.length; i += 3) {
    const a = s.charCodeAt(i) & 0xff;
    const b = i + 1 < s.length ? s.charCodeAt(i + 1) & 0xff : -1;
    const c = i + 2 < s.length ? s.charCodeAt(i + 2) & 0xff : -1;
    out += B64[a >> 2] + B64[((a & 3) << 4) | (b < 0 ? 0 : b >> 4)] + (b < 0 ? '=' : B64[((b & 15) << 2) | (c < 0 ? 0 : c >> 6)]) + (c < 0 ? '=' : B64[c & 63]);
  }
  return out;
}
