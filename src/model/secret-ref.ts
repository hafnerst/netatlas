/**
 * Secrets in a model (decision 7 of the device-settings plan, docs/FORMAT.md "Device settings"): a model file is
 * shared, diffed and published, so a password, a key or an SNMP community is written only as a REFERENCE that a
 * configuration generator resolves from its own store:
 *
 *   vault:<path>[#<field>]   a path in a secret store (segments of letters, digits, ".", "_" and "-"; no "." or ".."
 *                            segment, no empty segment, no escapes)               vault:net/core/enable#password
 *   env:<NAME>               an environment variable of the generator              env:RADIUS_KEY
 *   ${NAME}                  the same, in template spelling                        ${RADIUS_KEY}
 *   <name>                   a placeholder for the operator to fill in             <radius-secret>
 *
 * Nothing else is a reference. In particular no `file:` (a shared model must not make a generator read files of its
 * host into a device's configuration) and no escapes or Unicode look-alikes in a path (`vault:a／b`, `%2e%2e`).
 *
 * `literalSecretIn` looks for secrets written as text where a reference belongs: in vendor passthrough, in role
 * vendor hints (configuration lines), and, with a narrower rule, in free text such as banners and descriptions.
 * A public SSH key is no secret and is no finding: only a complete, well-formed one (`publicSshBlob`).
 * A finding names the line and the keyword it found, NEVER the value: messages, the Problems list, logs and exports
 * must not carry the secret on.
 *
 * DOM-free and linear: the length is checked first, no regular expression can backtrack on unbounded text.
 */

/** The schemes of a secret reference (`<scheme>:<rest>`); the placeholders `${NAME}` and `<name>` have none. */
export const SECRET_SCHEMES = ['vault', 'env'] as const;
export type SecretScheme = (typeof SECRET_SCHEMES)[number] | 'placeholder';

/** The longest reference. */
export const SECRET_REF_MAX = 200;

/** How a secret reference is spelled, for messages and the docs. */
export const SECRET_REF_HINT = 'vault:<path>, env:<NAME>, ${NAME} or <name>';

export type SecretRef = { ok: true; scheme: SecretScheme; path: string; field?: string } | { ok: false; reason: string };

const SEGMENT = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,63}$/;
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const PLACEHOLDER = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/**
 * A text as a secret reference, or why it is none. The reason never quotes the text (it may be the secret itself).
 * The text is taken as written: surrounding white space makes it no reference (the caller trims, if it wants to).
 */
export function parseSecretRef(text: string): SecretRef {
  const no = (reason: string): SecretRef => ({ ok: false, reason });
  if (text.length === 0) return no('it is empty');
  if (text.length > SECRET_REF_MAX) return no(`it is longer than ${SECRET_REF_MAX} characters`);
  if (text.charCodeAt(0) === 0x24 /* $ */) {
    if (text.length < 4 || text.charCodeAt(1) !== 0x7b || text.charCodeAt(text.length - 1) !== 0x7d) return no('a template reference is ${NAME}');
    const name = text.slice(2, -1);
    return ENV_NAME.test(name) ? { ok: true, scheme: 'placeholder', path: name } : no('a template reference is ${NAME}: letters, digits and "_"');
  }
  if (text.charCodeAt(0) === 0x3c /* < */) {
    if (text.charCodeAt(text.length - 1) !== 0x3e) return no('a placeholder is <name>');
    const name = text.slice(1, -1);
    return PLACEHOLDER.test(name) ? { ok: true, scheme: 'placeholder', path: name } : no('a placeholder is <name>: letters, digits, ".", "_" and "-", no spaces');
  }
  const colon = text.indexOf(':');
  if (colon <= 0) return no(`a secret reference is ${SECRET_REF_HINT}`);
  const scheme = text.slice(0, colon);
  const rest = text.slice(colon + 1);
  if (scheme === 'env') return ENV_NAME.test(rest) ? { ok: true, scheme: 'env', path: rest } : no('env: takes a variable name: letters, digits and "_"');
  if (scheme !== 'vault') return no(`the text before ":" is no secret store: ${SECRET_REF_HINT}`);
  const hash = rest.indexOf('#');
  const path = hash < 0 ? rest : rest.slice(0, hash);
  const field = hash < 0 ? undefined : rest.slice(hash + 1);
  if (field !== undefined && !SEGMENT.test(field)) return no('the field after "#" is letters, digits, ".", "_" and "-"');
  if (!path) return no('vault: takes a path');
  const segs = path.split('/');
  for (const s of segs) {
    if (s === '') return no('a vault path has no empty segment (no leading, trailing or double "/")');
    if (!SEGMENT.test(s)) return no('a vault path is segments of letters, digits, ".", "_" and "-", joined by "/"');
    if (/^\.+$/.test(s)) return no('a vault path has no "." or ".." segment');
  }
  return field === undefined ? { ok: true, scheme: 'vault', path } : { ok: true, scheme: 'vault', path, field };
}

/** Is a text a secret reference (as written)? */
export function isSecretRef(text: string): boolean {
  return parseSecretRef(text).ok;
}

// ------------------------------------------------------------ literal secrets in text

/** One place where text looks like it holds a secret: its line (from 1) and what gave it away. Never the value. */
export interface SecretFinding {
  line: number;
  /** a keyword from this module's own list ("password", "community" …), "hash", "private key" or "length" */
  what: string;
}

/**
 * `config`: configuration lines (passthrough, vendor hints): a secret keyword followed by a value that is no
 * reference. `prose`: free text (banners, descriptions): only the strong signals, so ordinary sentences about
 * passwords pass — a password hash, a private key block, and a keyword written as `keyword: value` / `keyword=value`.
 */
export type ScanMode = 'config' | 'prose';

/** Longer text is not scanned: it is a finding of its own (callers cap their text far below this). */
export const SCAN_MAX = 70000;

/** Keywords after which a configuration line writes a secret (lower case, matched as whole tokens). */
const KEYWORDS: readonly string[] = [
  'password',
  'passwd',
  'secret',
  'key',
  'key-string',
  'community',
  'psk',
  'pre-shared-key',
  'passphrase',
  'auth-key',
  'authentication-key',
  'priv-key',
  'encrypted-password',
  'message-digest-key',
  'shared-secret',
  'auth-password',
  'priv-password',
  'wpa-passphrase',
  'md5-key',
  'token',
  'api-key',
];
const KEYWORD_SET = new Set(KEYWORDS);

/** `auth <alg> <value>` (SNMPv3) and `priv <alg> [bits] <value>`: keywords only when an algorithm follows. */
const ALG_KEYWORDS = new Set(['auth', 'priv']);
const ALG = /^(md5|sha|sha-?(1|224|256|384|512)|hmac-[a-z0-9-]{1,20}|des|3des|aes|aes-?(128|192|256)|cmac-aes|128|192|256)$/;
/** A Cisco-style encryption type before the value (`secret 9 …`, `key 7 …`). */
const TYPE_DIGIT = /^[0-9]$/;

/** Words that follow a keyword without being a secret (`key chain`, `password policy` …). */
const NOT_A_VALUE = new Set([
  'chain',
  'policy',
  'encryption',
  'none',
  'prompt',
  'required',
  'min-length',
  'length',
  'history',
  'lifetime',
  'expire',
  'expiry',
  'expires',
  'complexity',
  'strength',
  'recovery',
  'reuse',
  'lockout',
  'type',
  'config-key',
  'exchange',
  'generate',
  'zeroize',
  'import',
  'export',
  'rotation',
  'id',
  'list',
  'view',
  'group',
  'is',
  'for',
  'of',
]);

/** A password hash (crypt formats, Junos $9$, Cisco $8$ / $9$): always a secret, in any mode. */
const HASH = /^\$(1|2[abxy]?|5|6|7|8|9|y|gy|md5|sha1|apr1|argon2(id|i|d)?|pbkdf2(-sha(1|256|512))?|scrypt)\$./;

/** A token without the quotes, brackets and punctuation that configuration syntaxes put around values. */
function bare(t: string): string {
  const trim = (x: string, strip: (c: number) => boolean): string => {
    let a = 0;
    let b = x.length;
    while (a < b && strip(x.charCodeAt(a))) a++;
    while (b > a && strip(x.charCodeAt(b - 1))) b--;
    return x.slice(a, b);
  };
  // quotes and separators first; a reference keeps its own brackets (`${NAME}`, `<name>`)
  const q = trim(t, (c) => c === 0x22 || c === 0x27 || c === 0x60 || c === 0x3b || c === 0x2c);
  if (isSecretRef(q)) return q;
  return trim(q, (c) => c === 0x7b || c === 0x7d || c === 0x28 || c === 0x29 || c === 0x5b || c === 0x5d);
}

/** Split `word=value` / `word:value` when the word is a keyword (`password=x`); otherwise null. */
function joined(tok: string): { word: string; value: string; sep: boolean } | null {
  for (let i = 1; i < tok.length && i < 40; i++) {
    const c = tok.charCodeAt(i);
    if (c === 0x3d || c === 0x3a) {
      const word = tok.slice(0, i).toLowerCase();
      if (KEYWORD_SET.has(word)) return { word, value: tok.slice(i + 1), sep: true };
      return null;
    }
  }
  return null;
}

// ------------------------------------------------------------ public SSH keys

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
/** Longer than a 16384-bit RSA key in base64. */
const BLOB_MAX = 4096;

/** Canonical, padded base64 as bytes, or null. */
function base64Bytes(t: string): number[] | null {
  if (!t.length || t.length > BLOB_MAX || t.length % 4 !== 0) return null;
  const pad = t.endsWith('==') ? 2 : t.endsWith('=') ? 1 : 0;
  const out: number[] = [];
  let acc = 0;
  let bits = 0;
  for (let i = 0; i < t.length - pad; i++) {
    const v = BASE64.indexOf(t.charAt(i));
    if (v < 0) return null;
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push(acc >> bits);
      acc &= (1 << bits) - 1;
    }
  }
  return acc === 0 ? out : null;
}

/** The point size of each ECDSA curve (uncompressed: 0x04, x, y). */
const CURVES: { readonly [curve: string]: number } = { nistp256: 65, nistp384: 97, nistp521: 133 };

/**
 * The type of the public SSH key that a base64 text is (RFC 4253, 5656, 8709: `ssh-ed25519`, `ssh-rsa`,
 * `ecdsa-sha2-nistp256` / 384 / 521), or null. The whole wire format is read, with every field's length, so neither a
 * text that only starts like a key nor a private key (whose container is another format) passes.
 */
export function publicSshBlob(text: string): string | null {
  // (each of these keys starts with the length of its type name: three zero bytes, "AAAA")
  if (!text.startsWith('AAAA')) return null;
  const b = base64Bytes(text);
  if (!b) return null;
  const fields: number[][] = [];
  let at = 0;
  while (at < b.length) {
    if (b.length - at < 4 || b[at] !== 0 || b[at + 1] !== 0 || fields.length === 3) return null;
    const len = b[at + 2] * 256 + b[at + 3];
    at += 4;
    if (len > b.length - at) return null;
    fields.push(b.slice(at, at + len));
    at += len;
  }
  const word = (f: number[]): string => (f.length <= 32 ? String.fromCharCode(...f) : '');
  const type = word(fields[0]);
  if (type === 'ssh-ed25519') return fields.length === 2 && fields[1].length === 32 ? type : null;
  if (fields.length !== 3) return null;
  const [, x, y] = fields;
  // (e: a small odd number; n: 1024 bits or more, positive and odd)
  if (type === 'ssh-rsa') return x.length >= 1 && x.length <= 8 && x[x.length - 1] % 2 === 1 && y.length >= 128 && y[0] < 128 && y[y.length - 1] % 2 === 1 ? type : null;
  const curve = word(x);
  if (!Object.prototype.hasOwnProperty.call(CURVES, curve) || type !== `ecdsa-sha2-${curve}`) return null;
  return y.length === CURVES[curve] && y[0] === 4 ? type : null;
}

const SSH_KEY_TYPE = /^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(256|384|521))$/;

/** Is a one-line text a public SSH key: `<type> <base64> [comment]` as in authorized_keys, or the base64 alone? */
export function isPublicSshKey(text: string): boolean {
  if (text.indexOf('\n') >= 0) return false;
  const toks = text.split(/[ \t]+/, 2);
  return SSH_KEY_TYPE.test(toks[0]) ? toks.length > 1 && publicSshBlob(toks[1]) === toks[0] : toks.length === 1 && publicSshBlob(toks[0]) !== null;
}

/** The longest public key line: its type, its key data and a comment. */
export const SSH_KEY_MAX = BLOB_MAX + 24 + 128;

/** The start of an unencrypted or encrypted OpenSSH private key's data ("openssh-key-v1"), without its BEGIN line. */
const OPENSSH_PRIVATE = 'b3BlbnNzaC1rZXktdjE';

/** Does a text hold a private SSH key: a PEM or OpenSSH block (or only its data), or a PuTTY key file? */
export function holdsPrivateKey(text: string): boolean {
  return (text.indexOf('-----BEGIN') >= 0 && text.indexOf('PRIVATE KEY') >= 0) || text.indexOf(OPENSSH_PRIVATE) >= 0 || text.indexOf('PuTTY-User-Key-File') >= 0;
}

/**
 * Why a text can't stand where a public SSH key is written as a plain value (`users[].ssh_keys`), or null when it can.
 * Stricter than `isPublicSshKey`: the comment is exported with the key, so it is short, printable ASCII without a
 * secret. The reason never quotes the text, which may be a private key.
 */
export function publicSshKeyProblem(text: string): string | null {
  if (holdsPrivateKey(text)) return 'this is a private key: write the public key (the .pub file). The private key was in this file, so replace the pair';
  if (text.length > SSH_KEY_MAX || !isPublicSshKey(text)) return 'this is no complete public SSH key: write one line, "ssh-ed25519 AAAA… comment" (Ed25519, RSA or ECDSA)';
  const comment = text.split(/[ \t]+/).slice(2).join(' ');
  if (comment.length > 128) return 'the comment after the public key is too long: at most 128 characters';
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x20 || c > 0x7e) return 'the comment after the public key holds a character that is not printable ASCII';
  }
  if (literalSecretIn(comment, 'prose').length) return 'the comment after the public key looks like it holds a secret: remove it';
  return null;
}

/** The key data (base64) of a public SSH key: two lines with it are one key, whatever their comments say. */
export function publicSshKeyData(text: string): string {
  const toks = text.split(/[ \t]+/, 2);
  return toks.length > 1 ? toks[1] : toks[0];
}

/** What a public key's words are read as: a reference is no finding after any keyword. */
const PUBLIC_KEY = '<public-key>';

/** The tokens of a line with each public SSH key (its type word and its base64) as `PUBLIC_KEY`; what follows is still read. */
function withoutPublicKeys(toks: string[]): string[] {
  return toks.map((t, i) => {
    if (publicSshBlob(t)) return PUBLIC_KEY;
    const blob = i + 1 < toks.length ? publicSshBlob(toks[i + 1]) : null;
    if (blob && t === blob) return PUBLIC_KEY;
    const j = joined(t);
    // `key=ssh-ed25519 AAAA…`, `key:AAAA…`
    return j && (publicSshBlob(j.value) || (blob && j.value === blob)) ? `${j.word}=${PUBLIC_KEY}` : t;
  });
}

/** Is a value written after a keyword a secret written as text? */
function literalValue(v: string, word: string): boolean {
  if (!v) return false;
  if (isSecretRef(v)) return false;
  const lv = v.toLowerCase();
  if (NOT_A_VALUE.has(lv)) return false;
  // a policy option after the keyword: `password minimum-length 12`, `password max-age 90`
  if (/^(min|max|minimum|maximum)-[a-z-]{1,30}$/.test(lv)) return false;
  // `key 1` in a key chain is the key's number, not the key
  if (NUMBERED.has(word) && /^[0-9]{1,10}$/.test(v)) return false;
  return true;
}

/** Keywords followed by a key number before the key (`key 1`, `message-digest-key 10 md5 …`). */
const NUMBERED = new Set(['key', 'message-digest-key', 'md5-key', 'authentication-key']);

/** In prose, `password: value` counts only when the value has a digit or a symbol: "Password: ask the NOC" passes. */
function proseValue(v: string): boolean {
  for (let i = 0; i < v.length; i++) {
    const c = v.charCodeAt(i);
    if (!((c >= 65 && c <= 90) || (c >= 97 && c <= 122))) return true;
  }
  return false;
}

/**
 * Where a text seems to hold a literal secret. Linear in the text; a text longer than `SCAN_MAX` is one finding
 * ("length"), never scanned in part. The result never contains any part of the text.
 */
export function literalSecretIn(text: string, mode: ScanMode = 'config'): SecretFinding[] {
  if (text.length > SCAN_MAX) return [{ line: 1, what: 'length' }];
  const out: SecretFinding[] = [];
  const lines = text.split('\n');
  for (let ln = 0; ln < lines.length; ln++) {
    const line = lines[ln];
    const found = (what: string): void => {
      if (!out.some((f) => f.line === ln + 1)) out.push({ line: ln + 1, what });
    };
    if (line.indexOf('-----BEGIN') >= 0 && line.indexOf('PRIVATE KEY') >= 0) {
      found('private key');
      continue;
    }
    const toks = withoutPublicKeys(line.split(/[ \t]+/).map(bare).filter((t) => t !== ''));
    for (let i = 0; i < toks.length; i++) {
      const tok = toks[i];
      if (HASH.test(tok)) {
        found('hash');
        break;
      }
      if (tok.startsWith(OPENSSH_PRIVATE)) {
        found('private key');
        break;
      }
      const j = joined(tok);
      if (j) {
        // `password=x`, `secret: x` (the value may also be the next token: `secret: x`)
        const v = j.value !== '' ? j.value : toks[i + 1] || '';
        if (literalValue(v, j.word) && (mode === 'config' || proseValue(v))) {
          found(j.word);
          break;
        }
        continue;
      }
      if (mode === 'prose') continue;
      const word = tok.toLowerCase();
      let k = i + 1;
      if (ALG_KEYWORDS.has(word)) {
        if (k >= toks.length || !ALG.test(toks[k].toLowerCase())) continue;
        while (k < toks.length && ALG.test(toks[k].toLowerCase())) k++;
      } else if (KEYWORD_SET.has(word)) {
        // an encryption type (`secret 9 …`), an algorithm (`md5`), and for keyed words a key number (`key 10 md5 …`)
        while (k < toks.length && (TYPE_DIGIT.test(toks[k]) || ALG.test(toks[k].toLowerCase()) || (NUMBERED.has(word) && /^[0-9]{1,10}$/.test(toks[k])))) k++;
      } else continue;
      if (k < toks.length && literalValue(toks[k], word)) {
        found(word);
        break;
      }
    }
  }
  return out;
}

/** A finding as a message: where and why, and what to write instead. Never the value. */
export function secretFindingText(f: SecretFinding, lines = true): string {
  const where = lines ? `line ${f.line}: ` : '';
  if (f.what === 'length') return `is too long to check for secrets (more than ${SCAN_MAX} characters)`;
  if (f.what === 'hash') return `${where}holds a password hash: hashes are secrets too; write a reference (${SECRET_REF_HINT})`;
  if (f.what === 'private key') return `${where}holds a private key: write a reference (${SECRET_REF_HINT})`;
  return `${where}looks like a secret written as text after "${f.what}": write a reference (${SECRET_REF_HINT}) instead`;
}

const SECRET_WORDS = new Set(['password', 'passwd', 'secret', 'key', 'community', 'psk', 'passphrase', 'token']);

const nameWords = (name: string): string[] => (name.length > 128 ? [] : name.toLowerCase().split(/[-_.\s]+/));

/** Does a setting or key name say it holds a secret (`snmp_password`, `radius-key`)? Its words, split at "_", "-", ".". */
export function isSecretName(name: string): boolean {
  return nameWords(name).some((w) => SECRET_WORDS.has(w));
}

/**
 * Should a custom setting of this name and type hold a reference instead? A text: when its name has a secret word, but
 * for a public key (`ssh_public_key`). A number or a fixed choice: only when the name ends in one (`enable_password`):
 * `password_history` and `password_max_age` are rules about a password. true / false never holds one.
 */
export function customSettingHoldsSecret(name: string, kind: 'bool' | 'enum' | 'number' | 'text'): boolean {
  if (kind === 'bool') return false;
  const w = nameWords(name);
  if (kind === 'text') return w.some((x, i) => SECRET_WORDS.has(x) && !(x === 'key' && w[i - 1] === 'public'));
  return SECRET_WORDS.has(w[w.length - 1]);
}
