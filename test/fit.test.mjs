// Fit to screen (src/ui/fit.ts): the whole picture in view, no box under the zoom bar.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fitView } from '../build/js/ui/fit.js';

const W = 1000;
const H = 700;
const BAR = { x: 12, y: 650, w: 220, h: 38 };
const shown = (v, o) => ({ x: o.x * v.k + v.tx, y: o.y * v.k + v.ty, w: o.w * v.k, h: o.h * v.k });
const under = (v, o) => {
  const r = shown(v, o);
  return r.x < BAR.x + BAR.w && r.x + r.w > BAR.x && r.y < BAR.y + BAR.h && r.y + r.h > BAR.y;
};
const inside = (v, b, top = 0) => {
  const r = shown(v, b);
  return r.x >= -0.01 && r.y >= top - 0.01 && r.x + r.w <= W + 0.01 && r.y + r.h <= H + 0.01;
};

test('without a box under the zoom bar the picture is centred at the largest zoom', () => {
  const b = { x: -100, y: 50, w: 2000, h: 1400 };
  const v = fitView(b, W, H, 0, BAR, [{ x: 900, y: 100, w: 200, h: 100 }]);
  assert.deepEqual(v, fitView(b, W, H));
  assert.ok(Math.abs(v.k - 0.48) < 1e-9 && inside(v, b));
  const r = shown(v, b);
  assert.ok(Math.abs(r.x + r.w / 2 - W / 2) < 0.01 && Math.abs(r.y + r.h / 2 - H / 2) < 0.01);
});

test('a wide picture moves up into the free room, a high one to the right, both at the same zoom', () => {
  for (const b of [{ x: 0, y: 0, w: 3000, h: 1950 }, { x: 0, y: 0, w: 2000, h: 2000 }]) {
    const box = { x: 0, y: b.h - 100, w: 200, h: 100 };
    const plain = fitView(b, W, H);
    assert.ok(under(plain, box), 'the case needs the bar over the box');
    const v = fitView(b, W, H, 0, BAR, [box]);
    assert.ok(!under(v, box) && inside(v, b));
    assert.equal(v.k, plain.k);
  }
});

test('without free room the picture gets smaller, by 15 % at most; below a banner it stays below it', () => {
  const b = { x: 0, y: 0, w: 2000, h: 1400 };
  const box = { x: 50, y: 1250, w: 200, h: 100 };
  const plain = fitView(b, W, H);
  assert.ok(under(plain, box));
  const v = fitView(b, W, H, 0, BAR, [box]);
  assert.ok(!under(v, box) && inside(v, b) && v.k < plain.k && v.k >= plain.k * 0.85, String(v.k / plain.k));
  const t = fitView(b, W, H, 60, BAR, [box]);
  assert.ok(!under(t, box) && inside(t, b, 60));
  // the bar over a whole small window: nothing is gained by a tiny picture
  const all = { x: 0, y: 0, w: W, h: H };
  assert.deepEqual(fitView(b, W, H, 0, all, [box]), plain);
});
