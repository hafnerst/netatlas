/**
 * The `parts:` of a link or an interconnect (model/cable-parts.ts): a list of
 * passive parts, each a mapping with exactly one kind key (connector, segment,
 * adapter, converter) and optional label, length (a segment's), speed (a
 * converter's or adapter's), description and attrs. Free text is never an
 * error; a misplaced key, a missing or a second kind key is.
 */
import { MAX_PARTS, PART_KINDS, lengthM } from '../model/cable-parts';
import { CablePart, PartKind } from '../model/types';
import { parseSpeed } from '../model/speed';
import { SCHEMA } from '../yaml/schema';
import { YNode } from '../yaml/parse';
import { Ctx, Reader, get, isNull } from './reader';

/**
 * Read the list at `node` (a link's or an interconnect's `parts`; none written: no parts). `owner` says where
 * it is: a `split` is for interconnects only, and not supported yet.
 */
export function readParts(r: Reader, c: Ctx, node: YNode | undefined, path: string, owner: 'link' | 'interconnect'): CablePart[] | undefined {
  if (isNull(node)) return undefined;
  const L = c.limits;
  const out: CablePart[] = [];
  r.list(node, path).forEach((n, i) => {
    const ppath = `${path}[${i}]`;
    if (i >= MAX_PARTS) {
      if (i === MAX_PARTS) c.error(n, path, `a cable has at most ${MAX_PARTS} parts`);
      return;
    }
    const m = r.map(n, ppath);
    if (!m) return;
    // (a split is the next addition: said, not guessed as a misspelling)
    const split = get(m, 'split');
    if (split !== undefined)
      c.error(split, ppath + '.split', owner === 'link' ? 'a split is only on interconnects, and not yet supported' : 'a split is not yet supported (a cable’s parts go from one end to the other)');
    r.keys(m, SCHEMA.cablePart.concat(split !== undefined ? ['split'] : []), ppath, ' (custom data belongs under "attrs:")');
    const kinds = PART_KINDS.filter((k) => !isNull(get(m, k)) || m.entries.has(k));
    if (kinds.length !== 1) {
      if (split === undefined || kinds.length > 1)
        c.error(m, ppath, kinds.length ? `a part has exactly one of ${PART_KINDS.join(', ')}, not ${kinds.join(' and ')}` : `a part needs one of ${PART_KINDS.join(', ')} (its kind, with its name: {converter: "RJ45 / FO MM"})`);
      return;
    }
    const kind = kinds[0] as PartKind;
    const text = r.field(m, kind, ppath, 80);
    if (text === undefined || !text.trim()) {
      c.error(m, ppath + '.' + kind, `${kind} needs its text (${kind === 'segment' ? 'its medium: fiber-mm, copper' : 'its name: ' + (kind === 'connector' ? 'RJ45, DB9' : 'RS-232 / USB')})`, { key: kind });
      return;
    }
    const length = r.field(m, 'length', ppath, 40);
    const speed = r.field(m, 'speed', ppath, 40);
    if (length !== undefined) {
      if (kind !== 'segment') c.error(get(m, 'length') as YNode, ppath + '.length', `length is for a segment (a ${kind} has none)`);
      else if (lengthM(length) === null) c.warn(get(m, 'length') as YNode, ppath + '.length', `length "${length}" is not understood: write a number with a unit (450m, 1.2km, 30cm, 10ft); it is used as text only`);
    }
    if (speed !== undefined) {
      if (kind !== 'converter' && kind !== 'adapter') c.error(get(m, 'speed') as YNode, ppath + '.speed', `speed is for a converter or an adapter (a ${kind} has none)`);
      else if (parseSpeed(speed) === null) c.warn(get(m, 'speed') as YNode, ppath + '.speed', `speed "${speed}" is not understood: write 100M, 1G, 10G; it limits nothing`);
    }
    out.push({
      kind,
      text: text.trim(),
      label: r.field(m, 'label', ppath, L.maxLabel),
      ...(length !== undefined && kind === 'segment' ? { length } : {}),
      ...(speed !== undefined && (kind === 'converter' || kind === 'adapter') ? { speed } : {}),
      description: r.field(m, 'description', ppath, L.maxDescription),
      attrs: r.attrs(get(m, 'attrs'), ppath + '.attrs'),
      line: m.line,
    });
  });
  return out.length ? out : undefined;
}
