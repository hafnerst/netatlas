/**
 * A text as a sentence of its own: a capital first letter, unless the text
 * starts with the id of one of the objects it is about (`refs`,
 * "device:visitor", "iface:sw2:p1"): an id is shown as it is written.
 */
export function asSentence(text: string, refs: Iterable<string>): string {
  const first = (/^[^\s:,;()]+/.exec(text) || [''])[0];
  if (first)
    for (const r of refs) {
      const id = r.slice(r.indexOf(':') + 1);
      if (id === first || id.indexOf(first + ':') === 0) return text;
    }
  return text.charAt(0).toUpperCase() + text.slice(1);
}
