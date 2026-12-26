/**
 * The character rules of a free text of the model (a contact, a description, a rule's Comment, a banner): one definition
 * for the settings, the rulesets' text cells, validation and the device configuration export. Imports nothing, so the
 * rulesets contract (model/ruleset.ts), which the settings catalog imports, can use it. DOM-free.
 */

/** The most lines of a banner. */
export const BANNER_LINES_MAX = 40;

const C0 = (c: number): boolean => c < 32 || (c >= 0x7f && c <= 0x9f);
const BIDI = (c: number): boolean => (c >= 0x202a && c <= 0x202e) || (c >= 0x2066 && c <= 0x2069) || c === 0x200e || c === 0x200f || c === 0x061c;

/**
 * What is wrong with a text value: control characters (in a banner, LF is allowed), bidi controls, U+2028 / U+2029 and
 * a BOM are errors; non-ASCII is a warning (many devices take ASCII only); over the length (or a banner's lines) is
 * an error. The rule of every free text the catalog holds (it-security's rules). Linear; the length first.
 */
export function textProblems(t: string, max: number, banner = false): Array<{ severity: 'error' | 'warning'; message: string }> {
  const out: Array<{ severity: 'error' | 'warning'; message: string }> = [];
  if (t.length > max) return [{ severity: 'error', message: `is ${t.length} characters long: at most ${max}` }];
  let lines = 1;
  let nonAscii = false;
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    if (c === 10 && banner) {
      lines++;
      continue;
    }
    if (C0(c) || BIDI(c) || c === 0x2028 || c === 0x2029 || c === 0xfeff) {
      out.push({ severity: 'error', message: `holds the invisible or control character U+${c.toString(16).toUpperCase().padStart(4, '0')} at ${i + 1}${c === 13 && banner ? ' (write line breaks as LF only)' : ''}` });
      return out;
    }
    if (c > 126) nonAscii = true;
  }
  if (banner && lines > BANNER_LINES_MAX) out.push({ severity: 'error', message: `has ${lines} lines: at most ${BANNER_LINES_MAX}` });
  if (nonAscii) out.push({ severity: 'warning', message: 'holds characters beyond ASCII, which many devices don’t take' });
  return out;
}
