// The SVG of a document's diagram as a vector list for the PDF
// (src/ui/vector-walk.ts): transforms applied, paint inherited and resolved,
// every shape as absolute M/L/C/Z, texts kept as text, and what it can't draw
// named in `omitted`. Run on hand-made element trees (the walker reads only
// localName, getAttribute, children and textContent).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load } from './helpers.mjs';

const W = load('ui/vector-walk.js');

/** A hand-made element: el('rect', { x: 1 }, child, …) or el('text', {…}, 'words'). */
function el(localName, attrs = {}, ...kids) {
  const children = kids.filter((k) => typeof k !== 'string');
  const own = kids.filter((k) => typeof k === 'string').join('');
  return {
    localName,
    children,
    getAttribute: (n) => (Object.prototype.hasOwnProperty.call(attrs, n) ? String(attrs[n]) : null),
    get textContent() {
      return own + children.map((c) => c.textContent).join('');
    },
  };
}

const near = (a, b, eps = 1e-3) => Math.abs(a - b) <= eps;

test('the viewBox origin and every transform are applied; stroke widths and dashes scale', () => {
  const pic = W.svgToVectors(
    el('svg', { viewBox: '-10 -20 200 100', width: 400 }, el('g', { transform: 'translate(10 20) scale(2)', stroke: '#336699', 'stroke-width': 1.5, fill: 'none' }, el('rect', { x: 0, y: 0, width: 5, height: 4, 'stroke-dasharray': '3 1' }))),
  );
  assert.equal(pic.width, 200);
  assert.equal(pic.height, 100);
  assert.deepEqual(pic.omitted, []);
  const [r] = pic.items;
  assert.equal(r.kind, 'shape');
  // translate(10,20) then viewBox origin (-10,-20) moved to 0,0: (0,0) → (20,40); scale 2
  assert.deepEqual(r.ops, [['M', 20, 40], ['L', 30, 40], ['L', 30, 48], ['L', 20, 48], ['Z']]);
  assert.deepEqual([r.fill, r.stroke, r.strokeWidth, r.dash], [null, [0x33, 0x66, 0x99], 3, [6, 2]]);
});

test('paths: M L H V C S Q T A Z, absolute and relative, become absolute M L C Z', () => {
  const pic = W.svgToVectors(el('svg', { viewBox: '0 0 100 100' }, el('path', { d: 'M10 10 h10 v10 H10 V10 l5 5 L0 0 c1 1 2 2 3 3 s4 4 5 5 q1 1 2 2 t2 2 Q0 0 1 1 a5 5 0 0 1 10 0 A5 5 0 1 0 0 0 z m1 1 2 2', fill: '#000' })));
  const ops = pic.items[0].ops;
  assert.ok(ops.every((o) => ['M', 'L', 'C', 'Z'].includes(o[0])), JSON.stringify(ops));
  assert.deepEqual(ops.slice(0, 7), [['M', 10, 10], ['L', 20, 10], ['L', 20, 20], ['L', 10, 20], ['L', 10, 10], ['L', 15, 15], ['L', 0, 0]]);
  // s mirrors the previous control point (2,2 relative to 0,0 → 2,2; current 3,3 → first control 4,4)
  assert.deepEqual(ops[8], ['C', 4, 4, 7, 7, 8, 8]);
  // a quadratic curve becomes a cubic with 2/3 control points
  assert.deepEqual(ops[9], ['C', 8.667, 8.667, 9.333, 9.333, 10, 10]);
  // an arc ends exactly at its end point; a half circle is two curves
  const z = ops.findIndex((o) => o[0] === 'Z');
  const last = ops[z - 1];
  assert.deepEqual(last.slice(-2), [0, 0]);
  // after Z, a relative moveto starts from the subpath's start; more pairs are linetos
  assert.deepEqual(ops.slice(z + 1), [['M', 11, 11], ['L', 13, 13]]);
});

test('an arc is a circle: its control points lie on the curve within a hair', () => {
  const pic = W.svgToVectors(el('svg', { viewBox: '0 0 100 100' }, el('path', { d: 'M60 50 A10 10 0 0 1 40 50 A10 10 0 0 1 60 50', fill: '#000' })));
  const ops = pic.items[0].ops;
  assert.equal(ops.length, 5, 'four quarter curves');
  for (const o of ops.slice(1)) {
    const [x1, y1, x2, y2, x, y] = o.slice(1);
    // the midpoint of a cubic quarter circle is on the circle
    const mx = (x + 3 * x2 + 3 * x1 + ops[ops.indexOf(o) - 1].slice(-2)[0]) / 8;
    const my = (y + 3 * y2 + 3 * y1 + ops[ops.indexOf(o) - 1].slice(-2)[1]) / 8;
    assert.ok(near(Math.hypot(mx - 50, my - 50), 10, 0.01), `${mx},${my}`);
  }
});

test('basic shapes: a circle, an ellipse, a rounded rectangle, a line and polygons', () => {
  const pic = W.svgToVectors(
    el('svg', { viewBox: '0 0 100 100', fill: '#fff', stroke: '#000' }, el('circle', { cx: 50, cy: 50, r: 10 }), el('ellipse', { cx: 0, cy: 0, rx: 4, ry: 2 }), el('rect', { x: 0, y: 0, width: 20, height: 10, rx: 3 }), el('line', { x1: 0, y1: 0, x2: 5, y2: 5 }), el('polygon', { points: '0,0 5,0 5,5' }), el('rect', { width: 0, height: 5 }), el('circle', { r: 0 })),
  );
  assert.deepEqual(pic.items.map((i) => i.ops.map((o) => o[0]).join('')), ['MCCCCZ', 'MCCCCZ', 'MLCLCLCLCZ', 'ML', 'MLLZ']);
  assert.deepEqual(pic.items[0].ops[0], ['M', 60, 50]);
});

test('paint: inherited, none, rgb(), short hex, opacity of groups multiplied in, hidden elements skipped', () => {
  const pic = W.svgToVectors(
    el(
      'svg',
      { viewBox: '0 0 10 10' },
      el('g', { fill: '#f80', opacity: 0.5 }, el('rect', { width: 1, height: 1, 'fill-opacity': 0.5 }), el('rect', { width: 1, height: 1, fill: 'rgb(1, 2, 3)', opacity: 0.5 }), el('rect', { width: 1, height: 1, fill: 'none' }), el('rect', { width: 1, height: 1, display: 'none' }), el('rect', { width: 1, height: 1, visibility: 'hidden' })),
    ),
  );
  assert.deepEqual(pic.items.map((i) => [i.fill, i.fillOpacity]), [[[255, 136, 0], 0.25], [[1, 2, 3], 0.25]]);
  assert.deepEqual(pic.omitted, []);
});

test('text: one item per tspan, with size, weight, anchor, halo and transform', () => {
  const pic = W.svgToVectors(
    el(
      'svg',
      { viewBox: '0 0 100 100', 'font-size': 12, 'font-family': 'system-ui, sans-serif' },
      el('text', { x: 5, y: 10, 'text-anchor': 'middle', 'font-weight': 600, fill: '#111', stroke: '#fff', 'stroke-width': 3, 'paint-order': 'stroke' }, el('tspan', { x: 5, y: 10 }, 'core-1'), el('tspan', { x: 5, y: 22, 'font-family': 'ui-monospace, monospace' }, '10.0.0.1/24'), el('title', {}, 'tooltip')),
      el('g', { transform: 'translate(50 50) scale(2) rotate(90)' }, el('text', { x: 0, y: 0, fill: '#000' }, '  a\n  b ')),
      el('text', { x: 0, y: 0, fill: '#000' }, '   '),
    ),
  );
  const [a, b, c] = pic.items;
  assert.equal(pic.items.length, 3, 'blank text is no item; a title is no text');
  assert.deepEqual([a.text, a.x, a.y, a.size, a.bold, a.anchor, a.mono, a.strokeFirst, a.stroke, a.strokeWidth], ['core-1', 5, 10, 12, true, 'middle', false, true, [255, 255, 255], 3]);
  assert.deepEqual([b.text, b.y, b.mono, b.bold], ['10.0.0.1/24', 22, true, true]);
  assert.deepEqual([c.text, c.x, c.y, c.size, c.angle], ['a b', 50, 50, 24, 90]);
});

test('what the PDF can\'t draw is named once, sorted: filters, images, markers, clip paths, gradients, other elements', () => {
  const pic = W.svgToVectors(
    el(
      'svg',
      { viewBox: '0 0 10 10' },
      el('rect', { width: 1, height: 1, fill: '#000', style: 'filter: drop-shadow(0 0 2px rgb(0, 0, 255))' }),
      el('rect', { width: 1, height: 1, fill: '#000', filter: 'url(#f)' }),
      el('image', { href: 'x.png' }),
      el('path', { d: 'M0 0 L1 1', stroke: '#000', 'marker-end': 'url(#m)' }),
      el('g', { 'clip-path': 'url(#c)' }),
      el('rect', { width: 1, height: 1, fill: 'url(#g)' }),
      el('foreignObject', {}),
      el('g', { transform: 'perspective(3)' }, el('rect', { width: 1, height: 1, fill: '#000' })),
    ),
  );
  assert.deepEqual(pic.omitted, ['a clip path or mask', 'a glow or shadow (filter)', 'a gradient or pattern (fill)', 'a line-end marker', 'an SVG “foreignObject” element', 'an element with a transform the PDF can\'t follow', 'an image']);
  // the shapes under a filter are still drawn, without it
  assert.equal(pic.items.filter((i) => i.kind === 'shape').length, 3);
});

test('broken path data is drawn up to the error; numbers never print as -0 or NaN', () => {
  const pic = W.svgToVectors(el('svg', { viewBox: '0 0 10 10' }, el('path', { d: 'M1 1 L2 2 L3 x 4 4', fill: '#000' }), el('path', { d: 'M-0.0001 0 L1 -0.0000001', stroke: '#000' })));
  assert.deepEqual(pic.items[0].ops, [['M', 1, 1], ['L', 2, 2]]);
  const flat = JSON.stringify(pic);
  assert.doesNotMatch(flat, /NaN|null,null|-0[,\]]/);
  assert.ok(Object.is(pic.items[1].ops[0][1], 0));
  assert.equal(JSON.stringify(W.svgToVectors(el('svg', { viewBox: '0 0 10 10' }, el('path', { d: 'M1 1 L2 2', stroke: '#000' })))), JSON.stringify(W.svgToVectors(el('svg', { viewBox: '0 0 10 10' }, el('path', { d: 'M1 1 L2 2', stroke: '#000' })))), 'deterministic');
});

test('automatic connections are on a layer of their own: marked by the walker, one optional content group in the PDF; without them the file has none', () => {
  const line = (d) => el('path', { d, fill: 'none', stroke: '#1864ab', 'stroke-width': 1.4, 'stroke-dasharray': '5 4' });
  const svg = (auto) =>
    el('svg', { viewBox: '0 0 100 100' }, el('g', { class: 'layer-members' }, line('M0 0H9')), ...(auto ? [el('g', { class: 'layer-auto' }, el('g', { class: 'auto-conn' }, line('M0 5H9')))] : []), el('g', { class: 'layer-relations' }, line('M0 9H9')), ...(auto ? [el('g', { class: 'layer-auto-labels' }, el('text', { x: 1, y: 1, fill: '#000' }, 'syslog · auto'))] : []));
  const pic = W.svgToVectors(svg(true));
  assert.deepEqual(pic.items.map((i) => i.layer), [undefined, 'auto', undefined, 'auto']);
  assert.deepEqual(pic.omitted, []);
  const { PdfDocument } = load('model/pdf-pages.js');
  const { drawPicture } = load('model/pdf-vector.js');
  const file = (p) => {
    const doc = new PdfDocument();
    for (let i = 0; i < 2; i++) drawPicture(doc.addPage(200, 200), p, 0, 200, 1);
    return Buffer.from(doc.build({ title: 't', compress: false })).toString('latin1');
  };
  const pdf = file(pic);
  const count = (s, re) => (s.match(re) || []).length;
  // one group for both pages, listed in the catalog, named in each page's resources; every mark is closed
  assert.equal(count(pdf, /\/Type \/OCG/g), 1);
  assert.equal(count(pdf, /\/OCProperties << \/OCGs \[\d+ 0 R\] \/D << \/Order \[\d+ 0 R\] >> >>/g), 1);
  assert.equal(count(pdf, /\/Properties << \/OC_auto \d+ 0 R >>/g), 2);
  assert.equal(count(pdf, /\/OC \/OC_auto BDC/g), 4);
  assert.equal(count(pdf, /^EMC$/gm), 4);
  const plain = file(W.svgToVectors(svg(false)));
  assert.ok(!/OCG|OCProperties|BDC|\/Properties/.test(plain));
});
