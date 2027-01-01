// What the public examples' comments promise, checked on the configured models: which communication gets there and
// back, which is blocked and by which device, and which clock has a source, also with something failed. The list is
// test/example-communications.json: one line per communication, with the outcome as it is meant to be.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { root, load, validate } from './helpers.mjs';

const C = load('analysis/communication.js');
const F = load('analysis/failure.js');
const T = load('analysis/timing.js');
const LIST = JSON.parse(readFileSync(join(root, 'test/example-communications.json'), 'utf8'));

/** "reaches", "blocked", "denied at fw" (each path, by that device's rules), "undecided"; for a clock "has a source" or "no source". */
export function outcome(model, q) {
  let ctx;
  if (q.failure) {
    const fc = F.failureCondition(model, q.failure);
    assert.deepEqual(fc.unknown, [], `${q.name}: what fails is in the model`);
    ctx = F.simulate(model, fc.refs).ctx;
  }
  if (q.clock) {
    const t = T.timingSource(model, q.from, ctx || {}, q.clock, null);
    return t && t.verdict === 'satisfied' && (!q.to || t.chain.includes(q.to)) ? 'has a source' : t && t.verdict === 'violated' ? 'no source' : 'undecided';
  }
  const c = C.checkCommunication(model, { from: q.from, to: q.to, service: q.service, vrf: q.vrf, family: q.family }, null, 'test', 0, ctx);
  assert.ok(!c.error, `${q.name}: ${c.error}`);
  if (c.verdict === 'satisfied') return 'reaches';
  const ends = c.trace ? c.trace.paths.map((p) => p.end) : [];
  if (!ends.length || ends.some((e) => e.kind !== 'stopped' || e.reason === 'runtime-route') || (c.outcome && c.outcome.truncated)) return ends.some((e) => e.kind === 'reached' || e.kind === 'delivered') ? 'gets there' : 'undecided';
  const at = [...new Set(ends.map((e) => e.device))].sort();
  return ends.every((e) => e.reason === 'denied') ? `denied at ${at.join(', ')}` : 'blocked';
}

test('every communication the examples promise has the outcome they promise', () => {
  const files = readdirSync(join(root, 'examples'));
  let n = 0;
  for (const [file, list] of Object.entries(LIST)) {
    assert.ok(files.includes(file), `${file} is a public example`);
    const { model, errors } = validate.loadModel(readFileSync(join(root, 'examples', file), 'utf8'));
    assert.deepEqual(errors, [], file);
    for (const q of list) {
      assert.equal(outcome(model, q), q.outcome, `${file}: ${q.name}`);
      n++;
    }
  }
  assert.ok(n > 100, `${n} communications`);
});
