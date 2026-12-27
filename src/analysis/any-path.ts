/**
 * Does any path of the model work at all? What Weak spots needs to know before it may say that nothing depends on a
 * single component: with no working path there is nothing to lose. A path counts when the answer comes back too.
 */
import type { Model } from '../model/types';
import { scopePairs } from './failure';
import { configuredWay } from './pair-way';

/** pairs tried at most (the same cap as the counting of What breaks) */
const TRIED = 600;

const known = new WeakMap<Model, boolean>();

/** a path works there and back, as What breaks decides it (`analysis/pair-way.ts`) */
function works(model: Model, from: string, to: string): boolean {
  const w = configuredWay(model, from, to);
  return w.state === 'ok' || w.state === 'partial';
}

/** True when two devices of the model reach each other, there and back (computed once per model; stops at the first). */
export function anyPathWorks(model: Model): boolean {
  let v = known.get(model);
  if (v === undefined) {
    v = scopePairs(model, { kind: 'entire' }, [], TRIED).pairs.some(([a, b]) => a < b && works(model, a, b));
    known.set(model, v);
  }
  return v;
}
