/**
 * The `parts:` of a link or an interconnect (model/cable-parts.ts): a list of
 * passive parts, each a mapping with exactly one kind key (connector, segment,
 * adapter, converter) and optional label, length (a segment's), speed (a
 * converter's or adapter's), description and attrs. Free text is never an
 * error; a misplaced key, a missing or a second kind key is.
 */
import { MAX_LEGS, MAX_PARTS, MIN_LEGS, PART_KINDS, endKey, lengthM } from '../model/cable-parts';
import { CableLeg, CablePart, CableSplit, IcAttachment, PartKind } from '../model/types';
import { parseSpeed } from '../model/speed';
import { SCHEMA } from '../yaml/schema';
import { YMap, YNode } from '../yaml/parse';
import { Ctx, Reader, get, isNull, suggest } from './reader';

/** The parts one cable has read so far, over its trunk and all its legs (the limit counts them together). */
export interface PartsBudget {
  used: number;
  /** a split the trunk's list ended with: read after the endpoints are known (readSplit) */
  split?: { node: YMap; path: string };
}

/**
 * Read the list at `node` (a link's, an interconnect's or a leg's `parts`; none written: no parts). `owner` says where
 * it is: a `split` is for an interconnect's trunk only, as its last entry (it is left in `budget.split`, read by
 * readSplit once the endpoints are known), never on a link or inside a leg.
 */
export function readParts(r: Reader, c: Ctx, node: YNode | undefined, path: string, owner: 'link' | 'interconnect' | 'leg', budget: PartsBudget = { used: 0 }): CablePart[] | undefined {
  if (isNull(node)) return undefined;
  const L = c.limits;
  const out: CablePart[] = [];
  const items = r.list(node, path);
  items.forEach((n, i) => {
    const ppath = `${path}[${i}]`;
    const m0 = r.map(n, ppath);
    if (!m0) return;
    const m = m0;
    // a split ends the trunk of an interconnect (said, not guessed as a misspelling)
    const split = get(m, 'split');
    if (split !== undefined) {
      if (owner === 'link') c.error(split, ppath + '.split', 'a split is only on interconnects (a link has two ends)');
      else if (owner === 'leg') c.error(split, ppath + '.split', 'a leg holds no split (a split is on the trunk, and there is one)');
      else if (i !== items.length - 1) c.error(split, ppath + '.split', 'a split is the last part of the trunk, and there is one: what comes after it goes in a leg’s "parts"');
      else budget.split = { node: m, path: ppath };
      return;
    }
    if (budget.used >= MAX_PARTS) {
      if (budget.used === MAX_PARTS) {
        budget.used++;
        c.error(n, path, `a cable has at most ${MAX_PARTS} parts (its trunk and all its legs together)`);
      }
      return;
    }
    r.keys(m, SCHEMA.cablePart, ppath, ' (custom data belongs under "attrs:")');
    const kinds = PART_KINDS.filter((k) => !isNull(get(m, k)) || m.entries.has(k));
    if (kinds.length !== 1) {
      c.error(m, ppath, kinds.length ? `a part has exactly one of ${PART_KINDS.join(', ')}, not ${kinds.join(' and ')}` : `a part needs one of ${PART_KINDS.join(', ')} (its kind, with its name: {converter: "RJ45 / FO MM"})`);
      return;
    }
    budget.used++;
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

/**
 * Read the split the trunk ended with (`budget.split`): its kind, label, description and attrs, and its two to eight
 * legs. Each leg's `end` names one endpoint, never the first, and every endpoint but the first has one leg. Returns
 * the split, or undefined when it is not usable (an error is written).
 */
export function readSplit(r: Reader, c: Ctx, budget: PartsBudget, endpoints: IcAttachment[]): CableSplit | undefined {
  const at = budget.split;
  if (!at) return undefined;
  const m = at.node;
  const path = at.path;
  const L = c.limits;
  r.keys(m, SCHEMA.cableSplit, path, ' (custom data belongs under "attrs:")');
  const text = r.field(m, 'split', path, 80);
  if (text === undefined || !text.trim()) c.error(m, path + '.split', 'split needs its text (its kind: "Y, RJ45 / 2 x RS-232")', { key: 'split' });
  const legsNode = get(m, 'legs');
  if (isNull(legsNode)) {
    c.error(m, path, `a split needs its "legs" (${MIN_LEGS} to ${MAX_LEGS}, each {end: device:port, parts: [...]})`, { key: 'legs' });
    return undefined;
  }
  const keys = endpoints.map(endKey);
  const first = keys[0];
  const legs: CableLeg[] = [];
  const named = new Set<string>();
  const items = r.list(legsNode, path + '.legs');
  if (items.length > MAX_LEGS) c.error(legsNode as YNode, path + '.legs', `a split has at most ${MAX_LEGS} legs (here ${items.length})`);
  items.slice(0, MAX_LEGS).forEach((n, j) => {
    const lpath = `${path}.legs[${j}]`;
    const lm = r.map(n, lpath);
    if (!lm) return;
    r.keys(lm, SCHEMA.cableLeg, lpath, ' (custom data belongs under "attrs:")');
    const end = r.reqStr(lm, 'end', lpath, 200);
    if (end === undefined) return;
    const en = get(lm, 'end') as YNode;
    if (keys.indexOf(end) < 0) c.error(en, lpath + '.end', `"${end}" is not an endpoint of this interconnect: a leg ends at one of its endpoints` + suggest(end, keys.slice(1)));
    else if (end === first) c.error(en, lpath + '.end', `"${end}" is the first endpoint, where the trunk starts: a leg ends at another one`);
    else if (named.has(end)) c.error(en, lpath + '.end', `"${end}" is the end of an earlier leg: each endpoint has one leg`);
    else named.add(end);
    const parts = readParts(r, c, get(lm, 'parts'), lpath + '.parts', 'leg', budget);
    legs.push({
      end,
      label: r.field(lm, 'label', lpath, L.maxLabel),
      description: r.field(lm, 'description', lpath, L.maxDescription),
      ...(parts ? { parts } : {}),
      line: lm.line,
    });
  });
  if (items.length < MIN_LEGS) c.error(legsNode as YNode, path + '.legs', `a split has at least ${MIN_LEGS} legs (here ${items.length}): with one, write the cable without a split`);
  for (const k of keys.slice(1)) if (!named.has(k) && items.length >= MIN_LEGS) c.error(legsNode as YNode, path + '.legs', `endpoint "${k}" is on no leg: every endpoint but the first ("${first}") is the end of one leg`);
  return {
    text: (text || '').trim(),
    label: r.field(m, 'label', path, L.maxLabel),
    description: r.field(m, 'description', path, L.maxDescription),
    attrs: r.attrs(get(m, 'attrs'), path + '.attrs'),
    legs,
    line: m.line,
  };
}
