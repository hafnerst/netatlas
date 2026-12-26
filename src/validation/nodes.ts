/** Where a model object is written, for checks that run once the whole model is read: the entry of a list by its id (or by itself, `- eth0`), then keys. */
import { YMap, YNode } from '../yaml/parse';
import { get, isNull } from './reader';

/** An entry of `m`'s list `key` whose `by` (its id) is `id`; undefined when it is not there. */
export function entryOf(m: YMap | undefined, key: string, id: string, by = 'id'): YMap | undefined {
  const list = m ? get(m, key) : undefined;
  if (!list || list.kind !== 'seq') return undefined;
  return list.items.find((x): x is YMap => {
    const n = x.kind === 'map' ? get(x, by) : undefined;
    return !!n && n.kind === 'scalar' && String(n.value) === id;
  });
}

/** The node at a chain of keys under a mapping: the last one that is written. */
export function under(m: YMap, keys: readonly string[]): YNode {
  let at: YNode = m;
  for (const k of keys) {
    const n: YNode | undefined = at.kind === 'map' ? get(at, k) : undefined;
    if (!n || isNull(n)) break;
    at = n;
  }
  return at;
}

/** An interface's entry on its device, whichever list it is in. */
export function ifaceEntryOf(dm: YMap | undefined, id: string): YMap | undefined {
  return entryOf(dm, 'interfaces', id) || entryOf(dm, 'logical_interfaces', id);
}
