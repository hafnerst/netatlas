/**
 * The keys of model/port-sides.ts: `port_sides` (a device), `side` (an interface or opaque port) and
 * `logical_side` (an interface or a device). They only place ports in the diagrams, so a problem is a
 * warning, never an error: the value is then ignored and the side chosen automatically.
 */
import { LOGICAL_SIDES, LogicalSide, SIDES, Side, isLogicalSide, isSide } from '../model/port-sides';
import { YMap, YNode } from '../yaml/parse';
import { Ctx, get, isNull, kindOf, scalarText } from './reader';

const AUTO = 'it is ignored and the side chosen automatically';

function sideText(n: YNode): string | undefined {
  return n.kind === 'scalar' ? scalarText(n) : undefined;
}

/** A device's `port_sides`: a list of 1–4 different edges; anything else is a warning and gives undefined (all four). */
export function readPortSides(c: Ctx, m: YMap, path: string): Side[] | undefined {
  const n = get(m, 'port_sides');
  if (isNull(n)) return undefined;
  const node = n as YNode;
  const p = path + '.port_sides';
  if (node.kind !== 'seq') {
    c.warn(node, p, `port_sides is a list of the edges the ports may sit on, such as [left, right] (found ${kindOf(node)}); ${AUTO}`);
    return undefined;
  }
  if (!node.items.length) {
    c.warn(node, p, `port_sides is empty: name at least one edge (${SIDES.join(', ')}), or delete the key for all four; ${AUTO}`);
    return undefined;
  }
  const seen = new Set<Side>();
  for (let i = 0; i < node.items.length; i++) {
    const it = node.items[i];
    const t = sideText(it);
    if (!isSide(t)) {
      c.warn(it, `${p}[${i}]`, `"${t === undefined ? kindOf(it) : t}" is not an edge: use ${SIDES.join(', ')}; port_sides ${AUTO.replace('it is', 'is')}`);
      return undefined;
    }
    if (seen.has(t)) {
      c.warn(it, `${p}[${i}]`, `port_sides names "${t}" twice; ${AUTO.replace('it is', 'the list is')}`);
      return undefined;
    }
    seen.add(t);
  }
  // in the format's order, so the same edges always give the same model
  return SIDES.filter((s) => seen.has(s));
}

/** An interface's (or opaque port's) `side`: one edge; anything else is a warning and gives undefined (automatic). */
export function readSide(c: Ctx, m: YMap, path: string): Side | undefined {
  const n = get(m, 'side');
  if (isNull(n)) return undefined;
  const t = sideText(n as YNode);
  if (isSide(t)) return t;
  c.warn(n as YNode, path + '.side', `"${t === undefined ? kindOf(n as YNode) : t}" is not an edge: side is one of ${SIDES.join(', ')}; ${AUTO}`);
  return undefined;
}

/** An interface's or a device's `logical_side`: left or right (the Logical view has ports on those sides only). */
export function readLogicalSide(c: Ctx, m: YMap, path: string): LogicalSide | undefined {
  const n = get(m, 'logical_side');
  if (isNull(n)) return undefined;
  const t = sideText(n as YNode);
  if (isLogicalSide(t)) return t;
  const why = t === 'top' || t === 'bottom' ? `the Logical view has ports only on the left and right of a box, so "${t}" can't be used` : `"${t === undefined ? kindOf(n as YNode) : t}" is not a side`;
  c.warn(n as YNode, path + '.logical_side', `${why}: logical_side is ${LOGICAL_SIDES.join(' or ')}; ${AUTO}`);
  return undefined;
}
