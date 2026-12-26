/**
 * A model inside a link: "#model=m1.<base64url of the deflate-raw bytes of
 * the YAML text (UTF-8)>". The fragment is never sent to a server, so the
 * link works from a file:// page, from a web server and as a bookmark; the
 * page loads nothing (a path or URL could not be read: connect-src 'none').
 *
 * DOM-free: the platform's CompressionStream / DecompressionStream do the
 * deflate (Node has them too), so there is no inflate of our own. The input
 * is untrusted: the parameter has a length cap, the inflate runs as a stream
 * and stops as soon as its output passes the cap (a decompression bomb of a
 * few KB never fills memory), and the text must be valid UTF-8.
 */

/** the scheme's version, the first part of the parameter; a later scheme gets "m2." */
export const MODEL_LINK_PREFIX = 'm1.';
/** the most text a link may hold: the same as the largest model file (src/yaml/parse.ts maxBytes) */
export const MODEL_LINK_MAX_TEXT = 2 * 1024 * 1024;
/** the longest parameter (prefix included) that is decoded; deflate of any model within the cap fits */
export const MODEL_LINK_MAX_PARAM = 1024 * 1024;
/** from this length on a link may be cut by mail and chat tools */
export const MODEL_LINK_WARN_LENGTH = 8000;

export type ModelLinkResult = { text: string } | { error: string };

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const VALUE: Int16Array = (() => {
  const t = new Int16Array(128).fill(-1);
  for (let i = 0; i < ALPHABET.length; i++) t[ALPHABET.charCodeAt(i)] = i;
  return t;
})();

function toBase64Url(b: Uint8Array): string {
  let out = '';
  for (let i = 0; i < b.length; i += 3) {
    const n = (b[i] << 16) | ((i + 1 < b.length ? b[i + 1] : 0) << 8) | (i + 2 < b.length ? b[i + 2] : 0);
    out += ALPHABET[(n >> 18) & 63] + ALPHABET[(n >> 12) & 63];
    if (i + 1 < b.length) out += ALPHABET[(n >> 6) & 63];
    if (i + 2 < b.length) out += ALPHABET[n & 63];
  }
  return out;
}

/** Bytes of base64url without padding; null for any other character or an impossible length. */
function fromBase64Url(s: string): Uint8Array | null {
  if (s.length % 4 === 1) return null;
  const out = new Uint8Array(Math.floor((s.length * 3) / 4));
  let o = 0;
  let acc = 0;
  let bits = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    const v = c < 128 ? VALUE[c] : -1;
    if (v < 0) return null;
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (acc >> bits) & 255;
      acc &= (1 << bits) - 1;
    }
  }
  // the unused bits of the last character must be zero (one spelling per value)
  return acc === 0 ? out : null;
}

async function deflate(bytes: Uint8Array): Promise<Uint8Array> {
  const cs = new CompressionStream('deflate-raw');
  const w = cs.writable.getWriter();
  void w.write(bytes as BufferSource).then(() => w.close()).catch(() => undefined);
  const parts: Uint8Array[] = [];
  let n = 0;
  const r = cs.readable.getReader();
  for (;;) {
    const { done, value } = await r.read();
    if (done) break;
    parts.push(value);
    n += value.length;
  }
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/**
 * How much compressed input goes into the inflate at a time. A browser inflates each written chunk to the
 * end before the reader sees any output (Chrome: a whole 750 KB bomb became 750 MiB in one step), so the
 * input is fed in slices and the next one only once the previous was taken: at most about 1 MiB of output
 * (deflate's ratio is at most 1032:1) is made past the cap before the stream is stopped.
 */
const INFLATE_SLICE = 1024;

/**
 * The inflated bytes, or null when the output passes `cap` (the stream is stopped there); throws on a bad stream.
 * Also the zip reader's inflate (model/zip.ts): a workbook is untrusted input as a link is.
 */
export async function inflate(bytes: Uint8Array, cap: number): Promise<Uint8Array | null> {
  const ds = new DecompressionStream('deflate-raw');
  const w = ds.writable.getWriter();
  let stopped = false;
  // a bad stream makes the writer fail too: the reader reports it, so this one is not left unhandled
  void (async () => {
    for (let i = 0; i < bytes.length && !stopped; i += INFLATE_SLICE) await w.write(bytes.subarray(i, i + INFLATE_SLICE) as BufferSource);
    if (!stopped) await w.close();
  })().catch(() => undefined);
  const r = ds.readable.getReader();
  const parts: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await r.read();
    if (done) break;
    n += value.length;
    if (n > cap) {
      stopped = true;
      await r.cancel().catch(() => undefined);
      void w.abort().catch(() => undefined);
      return null;
    }
    parts.push(value);
  }
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** The parameter value of a link for this YAML text, or an error when the text is over the cap or the platform has no deflate. */
export async function encodeModelLink(yaml: string): Promise<{ param: string } | { error: string }> {
  const bytes = new TextEncoder().encode(yaml);
  if (bytes.length > MODEL_LINK_MAX_TEXT) return { error: `The model is ${(bytes.length / 1048576).toFixed(1)} MiB; a link holds at most ${MODEL_LINK_MAX_TEXT / 1048576} MiB.` };
  if (typeof CompressionStream !== 'function') return { error: 'This browser cannot compress the model for a link.' };
  const param = MODEL_LINK_PREFIX + toBase64Url(await deflate(bytes));
  if (param.length > MODEL_LINK_MAX_PARAM) return { error: 'The model is too large for a link; save it as a file instead.' };
  return { param };
}

/** The YAML text of a link's parameter (the value after "model="), or why it can't be read. Never throws. */
export async function decodeModelLink(param: string): Promise<ModelLinkResult> {
  if (param === '') return { error: 'The link holds no model.' };
  if (param.length > MODEL_LINK_MAX_PARAM) return { error: 'The link is too long to open (over 1 MiB).' };
  if (!param.startsWith(MODEL_LINK_PREFIX)) return { error: /^m[0-9]+\./.test(param) ? 'The link was made by a newer version of NetAtlas and cannot be opened here.' : 'The link is not a NetAtlas model link.' };
  const body = param.slice(MODEL_LINK_PREFIX.length);
  if (body === '') return { error: 'The link holds no model.' };
  const bytes = fromBase64Url(body);
  if (!bytes) return { error: 'The link is damaged (it is not valid base64url text); it may have been cut or changed on its way.' };
  if (typeof DecompressionStream !== 'function') return { error: 'This browser cannot open a model link (no decompression).' };
  let raw: Uint8Array | null;
  try {
    raw = await inflate(bytes, MODEL_LINK_MAX_TEXT);
  } catch {
    return { error: 'The link is damaged (the model data cannot be decompressed); it may have been cut or changed on its way.' };
  }
  if (!raw) return { error: `The model in the link is larger than ${MODEL_LINK_MAX_TEXT / 1048576} MiB and was not opened.` };
  if (raw.length === 0) return { error: 'The link holds no model.' };
  try {
    return { text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(raw) };
  } catch {
    return { error: 'The model in the link is not valid UTF-8 text.' };
  }
}

/** The parameters of an address's fragment ("#a=b&c=d"): the last of each key; a part without "=" or with an empty key is ignored. */
export function hashParams(hash: string): Map<string, string> {
  const params = new Map<string, string>();
  for (const part of hash.replace(/^#/, '').split('&')) {
    const i = part.indexOf('=');
    if (i > 0) params.set(part.slice(0, i), part.slice(i + 1));
  }
  return params;
}

/** Does the fragment ask for view-only mode ("mode=view")? Any other value of mode, or none, is no. */
export const wantsViewOnly = (params: Map<string, string>): boolean => params.get('mode') === 'view';

/** The part of a URL before "?" and "#": a link's start, without a query (a signed or tokened address must not travel in a link). */
export const linkBase = (href: string): string => {
  const i = href.search(/[?#]/);
  return i < 0 ? href : href.slice(0, i);
};

/** The part of a URL before "#". */
export const withoutFragment = (href: string): string => {
  const i = href.indexOf('#');
  return i < 0 ? href : href.slice(0, i);
};
