// A cable that divides (`split:` on a point-to-point interconnect) in the Physical view: the fork is a small block laid out like a bus,
// the trunk and each leg a line to it with their parts; a cable without a split is laid out and drawn as before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, model, example, state, validate } from './helpers.mjs';
import { geometry, problems } from './scene-geometry.mjs';

const { layoutInput } = load('layout/input.js');
const { busGroup } = load('model/interconnect.js');
const { drawParts, legScope, TRUNK } = load('diagram/cable-parts.js');

const all = (n, f, out = []) => {
  if (f(n)) out.push(n);
  for (const c of n.children || []) all(c, f, out);
  return out;
};
const cls = (n, c) => (' ' + ((n.attrs && n.attrs.class) || '') + ' ').indexOf(' ' + c + ' ') >= 0;
const scene = (text) => {
  const s = new state.Session(model(text));
  s.setView('physical');
  return s.render();
};

test('the layout input: a cable with a split is a fork node and one connection per endpoint; a cable without one is unchanged (no `fork` key anywhere)', () => {
  const m = model(example('lab-setup.yaml'));
  const o = layoutInput(m).opaque;
  const fork = o.devices.filter((d) => d.fork);
  assert.equal(fork.length, 1);
  assert.equal(fork[0].id, 'console-y');
  assert.equal(fork[0].label, 'y1');
  assert.equal(fork[0].bus, 1);
  assert.equal(o.links.filter((l) => l.id.startsWith('console-y~')).length, 3, 'the trunk and two legs');
  // every other interconnect of the examples: no fork, and a point-to-point one is still one link
  for (const f of ['vme-rack.yaml', 'ot-network.yaml']) {
    const x = layoutInput(model(example(f))).opaque;
    assert.ok(!/"fork"/.test(JSON.stringify(x)), f);
  }
});

test('lab-setup: the console Y cable is drawn as a fork, a trunk and two legs, with the parts of each on their own line and field', () => {
  const root = scene(example('lab-setup.yaml')).root;
  const fork = all(root, (n) => cls(n, 'fork'));
  assert.equal(fork.length, 1);
  assert.equal(fork[0].attrs['data-field'], 'parts.2');
  assert.equal(all(fork[0], (n) => n.tag === 'text')[0].text, 'y1');
  const legs = all(root, (n) => cls(n, 'split-leg'));
  assert.deepEqual(legs.map((l) => l.attrs['data-field']).sort(), ['parts.2.legs.0', 'parts.2.legs.1']);
  assert.deepEqual(legs.map((l) => l.attrs['data-port']).sort(), ['pc:com1', 'pc:usb3']);
  assert.equal(all(root, (n) => cls(n, 'split-trunk')).length, 1);
  const fields = all(root, (n) => cls(n, 'part-mark') && /console-y/.test(n.attrs['data-ref'] || '')).map((m) => m.attrs['data-field']).sort();
  // (the trunk's labelled connector J1: its tick and its tag, both of part 0)
  assert.deepEqual(fields, ['parts.0', 'parts.0', 'parts.2.legs.0.parts.0', 'parts.2.legs.1.parts.0', 'parts.2.legs.1.parts.1']);
});

test('drawParts with a leg scope names the fields of the leg’s parts and keeps its marks clear of what it is told to avoid', () => {
  const parts = [{ kind: 'adapter', text: 'RS-232 / USB', label: 'FTDI', attrs: [], line: 0 }, { kind: 'connector', text: 'USB-A', attrs: [], line: 0 }];
  const line = [{ x: 0, y: 0 }, { x: 200, y: 0 }];
  const d = drawParts('interconnect:x', parts, line, 'unspecified', 2, [], legScope(3, 1));
  assert.deepEqual(d.marks.map((m) => m.attrs['data-field']), ['parts.3.legs.1.parts.0', 'parts.3.legs.1.parts.1']);
  assert.deepEqual(d.marks.map((m) => m.attrs['data-part']), ['3.legs.1.parts.0', '3.legs.1.parts.1']);
  assert.deepEqual(drawParts('interconnect:x', parts, line, 'unspecified', 2, [], TRUNK).marks.map((m) => m.attrs['data-field']), ['parts.0', 'parts.1']);
});

test('the lab-setup Y cable: its fork keeps its saved position (no "ignored" warning), and no line of it runs through a device (the readability checks now measure interconnect lines too)', () => {
  const text = example('lab-setup.yaml');
  const r = validate.loadModel(text);
  assert.ok(!r.warnings.some((w) => /console-y/.test(w.message)), r.warnings.map((w) => w.message).join('; '));
  const root = scene(text).root;
  const g = geometry(root);
  assert.equal(g.icLines.filter((l) => /console-y/.test(l.ref)).length, 3, 'the check sees the trunk and both legs');
  assert.deepEqual(problems(root).filter((x) => /console-y/.test(x)), []);
  const fork = all(root, (n) => cls(n, 'fork'))[0];
  const bar = all(fork, (n) => n.tag === 'rect')[0].attrs;
  assert.deepEqual([Number(bar.x) + Number(bar.width) / 2, Number(bar.y) + Number(bar.height) / 2], [300, 440]);
});

test('the fork of a split cable belongs to its trunk end’s group (one rule for the layout, the group frames and the checks), whatever the legs’ groups', () => {
  const m = model(example('lab-setup.yaml'));
  const ic = m.index.interconnects.get('console-y');
  assert.equal(m.index.devices.get('mc').group, 'rack');
  assert.equal(m.index.devices.get('pc').group, 'desk');
  assert.equal(busGroup(m.index, ic), 'rack');
  assert.equal(layoutInput(m).opaque.devices.find((d) => d.fork).group, 'rack');
});
