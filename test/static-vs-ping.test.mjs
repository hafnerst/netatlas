/**
 * The guard on "reachable": over every public example, the static check of a ping between every two addressed devices
 * (there and back, analysis/communication.ts) against the ping itself in the simulation. They agree, but for the pairs
 * named here with the reason; a difference that is not named, and a name that no longer differs, both fail.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { example, load, model, publicExampleNames } from './helpers.mjs';

const { checkCommunication } = load('analysis/communication.js');
const { scopePairs } = load('analysis/failure.js');
const { Simulation } = load('analysis/sim/simulation.js');

/** example → "from>to" → why the two differ there (known, and meant to stay visible) */
const KNOWN = {
  'enterprise-wan.yaml': {
    // ham-rtr is on the carrier's LTE network only by its DHCP lease: the configured model knows no address of it there
    'ham-rtr>isp2-pe': 'runtime address',
  },
};

for (const name of publicExampleNames) {
  test(`${name}: a ping gets an answer exactly where the static check says so`, () => {
    const m = model(example(name));
    const { pairs } = scopePairs(m, { kind: 'entire' }, [], 1e6);
    const s = new Simulation(m);
    s.runTo(120000);
    const sent = [];
    let undecided = 0;
    for (const [from, to] of pairs) {
      const c = checkCommunication(m, { from, to, service: 'icmp' });
      // (indeterminate claims nothing: a runtime address, a policy that is not evaluated)
      if (c.verdict !== 'satisfied' && c.verdict !== 'violated') {
        undecided++;
        continue;
      }
      if (!c.to || !c.to.address) continue;
      const r = s.sendTest({ from, to: c.to.address, kind: 'icmp' });
      sent.push({ pair: `${from}>${to}`, c, r });
      if (sent.length % 25 === 0) s.runTo(s.now + 1500);
    }
    s.runTo(s.now + 15000);
    const known = KNOWN[name] || {};
    const differ = [];
    for (const { pair, c, r } of sent) {
      const ok = typeof r !== 'string' && r.ok;
      if (ok !== (c.verdict === 'satisfied')) differ.push([pair, `${pair}: static ${c.verdict} (${c.headline}), simulation ${typeof r === 'string' ? r : r.result}`]);
    }
    assert.ok(sent.length > undecided || !pairs.length, `${name}: ${sent.length} pairs decided, ${undecided} not`);
    assert.deepEqual(differ.filter(([p]) => !known[p]).map(([, t]) => t), [], 'differences that are not known');
    const now = new Set(differ.map(([p]) => p));
    assert.deepEqual(Object.keys(known).filter((p) => !now.has(p)), [], 'known differences that are gone: take them off the list');
  });
}
