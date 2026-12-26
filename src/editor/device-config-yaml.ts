/**
 * Writes a device configuration (analysis/device-config.ts) as YAML with the
 * format's own writer, so it is quoted, indented and ordered like every other
 * NetAtlas file. Lists of plain values are written in flow style; the order of
 * the tree is the order of the text.
 */
import { YNode, boolNode, mapNode, numNode, seqNode, strNode } from '../yaml/parse';
import { stringifyYaml } from '../yaml/write';
import type { DcObj, DcValue } from '../analysis/device-config';

function node(v: DcValue): YNode {
  if (typeof v === 'string') return strNode(v);
  if (typeof v === 'number') return numNode(v);
  if (typeof v === 'boolean') return boolNode(v);
  if (Array.isArray(v)) {
    const flat = v.every((x) => typeof x === 'string' || typeof x === 'number' || typeof x === 'boolean');
    return seqNode(v.map(node), flat);
  }
  const notes = v.notes;
  const m = mapNode(v.entries.map(([k, x]): [string, YNode] => [k, node(x)]));
  // a note is a comment after the entry's value (its origin); a mapping holding one is written as a block
  if (notes)
    for (const [k, n] of notes) {
      const e = m.entries.get(k);
      if (e) e.value.comment = '# ' + n.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ');
    }
  return m;
}

/** The document's text: one trailing newline, no timestamp, the same model the same bytes. */
export function deviceConfigYaml(config: DcObj): string {
  return stringifyYaml(node(config));
}
