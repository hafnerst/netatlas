// Automatic connections in the Logical view (diagram/auto-lines.ts): drawn last, never moving anything of the model.
import test from 'node:test';
import assert from 'node:assert/strict';
import { load, model } from './helpers.mjs';

const { Session } = await load('diagram/session.js');
const { renderLogical } = await load('diagram/logical.js');
const { renderAutoLines, BUNDLE_R } = await load('diagram/auto-lines.js');
const { LabelPlacer } = await load('diagram/labels.js');

const all = (n, cls, out = []) => {
  if (((n.attrs && n.attrs.class) || '').split(' ').includes(cls)) out.push(n);
  for (const c of n.children || []) if (c) all(c, cls, out);
  return out;
};
const space = (boxes, more = {}) => ({
  box: (id) => boxes[id],
  boxes: Object.keys(boxes).map((id) => ({ id, r: { x: boxes[id].cx - boxes[id].w / 2, y: boxes[id].cy - boxes[id].h / 2, w: boxes[id].w, h: boxes[id].h } })),
  others: [], placer: new LabelPlacer(), showLabels: true, orthogonal: false, ...more,
});
const at = (cx, cy) => ({ cx, cy, w: 100, h: 50 });
const points = (d) => d.slice(1).split('L').map((p) => p.split(' ').map(Number));
const line = (ref, from, to, text = 'syslog · auto') => ({ ref, protocol: 'syslog', text, from, to });

test('one line: a dashed path between the two boxes, the arrow at the server, the label with its ref', () => {
  const s = renderAutoLines([line('auto:a', ['a'], ['b'])], space({ a: at(0, 0), b: at(400, 0) }));
  assert.equal(s.lines.length, 1);
  assert.equal(s.lines[0].attrs['data-ref'], 'auto:a');
  const p = points(all(s.lines[0], 'auto-line')[0].attrs.d);
  assert.deepEqual([p[0], p[p.length - 1]], [[51, 0], [349, 0]]);
  assert.match(all(s.lines[0], 'auto-arrow')[0].attrs.d, /^M349 0L/);
  assert.equal(s.labels.filter((x) => x.attrs['data-ref'] === 'auto:a').length, 1);
});

test('lines of the same two devices, in either direction, do not fall on one another', () => {
  const s = renderAutoLines([line('1', ['a'], ['b']), line('2', ['b'], ['a']), line('3', ['a'], ['b'])], space({ a: at(0, 0), b: at(400, 0) }));
  const ys = s.lines.map((l) => points(all(l, 'auto-line')[0].attrs.d)[0][1]);
  assert.equal(new Set(ys).size, 3, String(ys));
});

test('a line goes around another device, and one to a device that is not drawn is left out', () => {
  const boxes = { a: at(0, 0), b: at(600, 0), c: at(300, 0) };
  const s = renderAutoLines([line('1', ['a'], ['b']), line('2', ['a'], ['gone'])], space(boxes));
  assert.equal(s.lines.length, 1);
  assert.ok(points(all(s.lines[0], 'auto-line')[0].attrs.d).length > 2);
});

test('a bundle: one node clear of the boxes, a line per sender, one arrow at the server, the count', () => {
  const boxes = { srv: at(0, 0) };
  for (let i = 0; i < 9; i++) boxes['c' + i] = at(-600 + i * 150, 400);
  const from = Object.keys(boxes).filter((x) => x !== 'srv');
  const s = renderAutoLines([line('h', from, ['srv'], 'syslog · 9 senders · auto')], space(boxes));
  assert.equal(all(s.lines[0], 'auto-line').length, 10);
  assert.equal(all(s.lines[0], 'auto-arrow').length, 1);
  const n = all(s.lines[0], 'auto-node')[0].attrs;
  for (const b of Object.values(boxes)) assert.ok(Math.abs(n.cx - b.cx) >= b.w / 2 + BUNDLE_R || Math.abs(n.cy - b.cy) >= b.h / 2 + BUNDLE_R);
  assert.equal(all(s.lines[0], 'auto-count')[0].text, '9');
});

test('in a real view nothing else moves: the scene without the two layers is the scene without the lines', () => {
  const s = new Session(model(`netatlas: 1
devices:
  - {id: r1, type: router, interfaces: [{id: e0, ip: 10.0.0.1/24}]}
  - {id: r2, type: router, interfaces: [{id: e0, ip: 10.0.0.2/24}]}
  - {id: log1, type: server, interfaces: [{id: e0, ip: 10.0.0.9/24}]}
networks: [{id: lan, cidr: 10.0.0.0/24}]
relations: [{id: o, protocol: ospf, endpoints: [r1, r2]}]
`));
  s.setView('logical');
  s.state.showAuto = false;
  const opts = { showLabels: true, showNetworks: true, hiddenProtocols: new Set(), positions: new Map() };
  const lay = s.logicalLayout();
  for (const orthogonal of [false, true]) {
    const plain = renderLogical(s.model, lay, { ...opts, orthogonal });
    const auto = renderLogical(s.model, lay, { ...opts, orthogonal, auto: [line('1', ['r1'], ['log1']), line('2', ['r1'], ['r2'])] });
    assert.equal(all(auto.root, 'auto-conn').length, 2);
    auto.root.children = auto.root.children.filter((c) => !/layer-auto/.test(c.attrs.class));
    assert.deepEqual(auto.root, plain.root);
    assert.equal(auto.conflicts, plain.conflicts);
    assert.deepEqual(renderLogical(s.model, lay, { ...opts, orthogonal, auto: [] }), plain);
  }
});
