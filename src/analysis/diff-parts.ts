/**
 * What the two halves of a model comparison share (model-diff.ts: the model differences; the functional differences
 * beside it): which rows of an ordered list moved, and how a value is shown without a secret. Pure, DOM-free.
 */
import { isSecretName, isSecretRef, literalSecretIn } from '../model/secret-ref';

// ------------------------------------------------------------ order

/**
 * The entries whose place among the surviving entries changed. `before` and `after` are the keys in order, each key
 * at most once per list; a key that is only on one side is left out (added or removed, not moved).
 *
 * An entry stays when it is in EVERY longest common subsequence. So one row moved past a hundred others is one moved
 * row, and two neighbours swapped are two: neither of them can be said to have stayed. O(n log n).
 */
export function movedKeys(before: readonly string[], after: readonly string[]): Set<string> {
  const at = new Map<string, number>();
  before.forEach((k, i) => at.set(k, i));
  const keys = after.filter((k) => at.has(k));
  const seq = keys.map((k) => at.get(k) as number);
  // the length of the longest increasing run that ends at each entry, and of the one that starts there
  const ends = risingLengths(seq);
  const starts = risingLengths(seq.map((x) => -x).reverse()).reverse();
  let longest = 0;
  for (const n of ends) if (n > longest) longest = n;
  // an entry is in some longest run when both parts add up; in every one when no other such entry has its place
  const atPlace = new Map<number, number>();
  const inSome = seq.map((_, i) => ends[i] + starts[i] - 1 === longest);
  inSome.forEach((yes, i) => {
    if (yes) atPlace.set(ends[i], (atPlace.get(ends[i]) || 0) + 1);
  });
  return new Set(keys.filter((_, i) => !(inSome[i] && atPlace.get(ends[i]) === 1)));
}

function risingLengths(seq: readonly number[]): number[] {
  const tails: number[] = [];
  return seq.map((x) => {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (tails[mid] < x) lo = mid + 1;
      else hi = mid;
    }
    tails[lo] = x;
    return lo + 1;
  });
}

// ------------------------------------------------------------ secrets

/** What stands in place of a secret (or of a text that holds one). */
export const SECRET_SHOWN = '(secret)';

/**
 * Does a key's name say that its value is never shown? A public key is public and a key's id (`auth-key-id`) is a
 * number; a certificate comes with its key. For a setting ask the catalog first (model-diff.ts): `password_min_length`
 * is no password.
 */
export function isSecretKey(key: string): boolean {
  const k = key.toLowerCase();
  if (k === 'public_key' || k === 'public-key' || k.endsWith('key-id') || k.endsWith('key_id')) return false;
  return k === 'certificate' || isSecretName(key);
}

/** User info with a password in a URL (`//user:password@host`), by a scan (linear). */
function hasUrlPassword(text: string): boolean {
  for (let i = text.indexOf('//'); i >= 0; i = text.indexOf('//', i + 2)) {
    let colon = false;
    for (let j = i + 2; j < text.length; j++) {
      const c = text.charCodeAt(j);
      if (c <= 32 || c === 0x2f /* / */) break;
      if (c === 0x3a /* : */) colon = true;
      else if (c === 0x40 /* @ */ && colon) return true;
    }
  }
  return false;
}

/** A reference to a secret somewhere in a text: `vault:x`, `env:X`, `${X}`. */
function hasReference(text: string): boolean {
  if (text.indexOf('${') >= 0) return true;
  const low = text.toLowerCase();
  for (const scheme of ['vault:', 'env:']) {
    for (let i = low.indexOf(scheme); i >= 0; i = low.indexOf(scheme, i + 1)) {
      const before = i > 0 ? low.charCodeAt(i - 1) : 32;
      const word = (before >= 48 && before <= 57) || (before >= 97 && before <= 122) || before === 0x5f;
      if (!word && i + scheme.length < low.length && low.charCodeAt(i + scheme.length) > 32) return true;
    }
  }
  return false;
}

/**
 * Must a text not be shown? It is a secret reference, or it holds one, or it looks like a secret written as text
 * (a file with that error is still compared). `config`: configuration lines (vendor passthrough, vendor hints), where
 * a `<placeholder>` counts too; else free text. The whole text is hidden, never a part of it: a key block's lines
 * after the first don't look like a secret by themselves.
 */
export function holdsSecret(text: string, config = false): boolean {
  if (hasReference(text) || hasUrlPassword(text) || literalSecretIn(text, config ? 'config' : 'prose').length > 0) return true;
  return config && text.split(/\s+/).some((t) => t !== '' && isSecretRef(t));
}

/** A value's text as it may be shown, by the key it is written under. */
export function shownText(key: string, text: string, config = false): string {
  if (isSecretKey(key) || holdsSecret(text, config) || (config && holdsSecret(key + ' ' + text, true))) return SECRET_SHOWN;
  return text;
}
