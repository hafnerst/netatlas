// The rules of the diagram's keyboard (src/ui/diagram-keys.ts), without a browser: the nearest object in a direction,
// the reading order, and the words a screen reader hears. How it works on screen: diagram-keys-browser.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { load, root } from './helpers.mjs';

const K = await load('ui/diagram-keys.js');
const { ModelDoc } = await load('editor/document.js');

const spots = [
  { ref: 'device:a', x: 0, y: 0 },
  { ref: 'device:b', x: 100, y: 10 },
  { ref: 'device:c', x: 60, y: 90 },
  { ref: 'device:d', x: 0, y: 200 },
  { ref: 'link:x', x: 50, y: 5 },
];
const at = (ref) => spots.find((s) => s.ref === ref);

test('an arrow goes to the nearest object in its direction, what lies off it counting double; none there: null', () => {
  assert.equal(K.nearestIn(spots, at('device:a'), 'right').ref, 'link:x', 'the cable between two boxes comes first');
  assert.equal(K.nearestIn(spots, at('link:x'), 'right').ref, 'device:b');
  assert.equal(K.nearestIn(spots, at('device:a'), 'down').ref, 'link:x');
  assert.equal(K.nearestIn(spots, at('device:d'), 'up').ref, 'device:a');
  assert.equal(K.nearestIn(spots, at('device:a'), 'left'), null);
  assert.equal(K.nearestIn([...spots].reverse(), at('device:a'), 'right').ref, 'link:x', 'not the order of the list');
  const twins = [{ ref: 'device:z', x: 10, y: 5 }, { ref: 'device:y', x: 10, y: -5 }];
  assert.equal(K.nearestIn(twins, { ref: 'q', x: 0, y: 0 }, 'right').ref, 'device:y', 'as near: by name');
  assert.equal(K.nearestIn([...twins].reverse(), { ref: 'q', x: 0, y: 0 }, 'right').ref, 'device:y');
});

test('the reading order holds every object once, whatever the order it was drawn in', () => {
  const order = K.readingOrder(spots).map((s) => s.ref);
  assert.deepEqual(order, ['device:a', 'link:x', 'device:b', 'device:c', 'device:d']);
  assert.deepEqual(K.readingOrder([...spots].reverse()).map((s) => s.ref), order);
  assert.equal(K.nearestTo(spots, { x: 58, y: 80 }).ref, 'device:c');
  assert.equal(K.nearestTo([], { x: 0, y: 0 }), null);
});

test('the state in words: selected, off, down; a device powered off is not also called down', () => {
  assert.deepEqual(K.stateWords({ contains: (c) => ['selected', 'an-off'].includes(c) }), ['selected', 'turned off']);
  assert.deepEqual(K.stateWords({ contains: (c) => ['sim-off', 'sim-down'].includes(c) }), ['powered off']);
  assert.deepEqual(K.stateWords({ contains: (c) => c === 'sim-down' }), ['down']);
  assert.deepEqual(K.stateWords({ contains: () => false }), []);
});

test('the name says the kind and the name of every object of the public examples, in one line without arrows', () => {
  const dir = join(root, 'examples');
  let n = 0;
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.yaml'))) {
    const m = ModelDoc.fromText(readFileSync(join(dir, f), 'utf8'), f, 'file').doc.result.model;
    const all = [['device', m.devices], ['link', m.links], ['relation', m.relations], ['network', m.networks], ['group', m.groups], ['interconnect', m.interconnects]];
    for (const [kind, list] of all)
      for (const o of list) {
        const said = K.spokenName(m, `${kind}:${o.id}`);
        n++;
        assert.ok(said.length > 1 && !/[⟷→↔·\n]/.test(said), `${f} ${kind}:${o.id}: ${said}`);
        if (kind === 'link') assert.match(said, /^Cable, .+ to .+/);
        if (kind === 'group') assert.ok(said.startsWith('Group, '), said);
      }
  }
  assert.ok(n > 500, `${n} objects`);
});
