// The diagram seen from far away (src/ui/far-view.ts): each box shows its name and icon, the names at one size.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FAR_BELOW, farName, farSize, farStep, farTitles, nameRoom, wireGaps } from '../build/js/ui/far-view.js';
import { textWidth } from '../build/js/layout/text.js';

test('from near nothing changes; far away the names are sized again only at each step of the zoom', () => {
  assert.equal(farStep(1), 0);
  assert.equal(farStep(FAR_BELOW), 0);
  assert.equal(farStep(FAR_BELOW - 0.01), 1);
  assert.ok(farStep(0.3) > farStep(0.5));
  assert.equal(farStep(0.29), farStep(0.3));
});

test('a name fills its box: larger than the 13 px it is drawn at from near, never wider or higher than the box', () => {
  for (const [name, w, h] of [['hq-core1', 150, 116], ['hq-log (syslog)', 160, 110], ['ISP-1 PE', 150, 80], ['muc-rtr', 150, 150], ['r1', 120, 44]]) {
    const size = nameRoom(name, w, h, 13 / 0.3, true);
    const f = farName(name, w, h, size);
    assert.ok(f.size === size && size > 13, `${name}: ${f.size}`);
    assert.ok(f.icon > 0, `${name} keeps its icon`);
    // at a larger size the name stays, alone
    const large = nameRoom(name, w, h, 13 / 0.3);
    assert.ok(large >= size && farName(name, w, h, large).size === large, `${name}: ${large}`);
    const wide = Math.max(...f.lines.map((l) => textWidth(l, f.size)));
    assert.ok(wide + (f.over ? 0 : f.icon) <= w, `${name}: ${wide}`);
    // (the last line 1.2 of the size high, the ones above it 1.1 apart)
    assert.ok(((f.lines.length - 1) * 1.1 + 1.2) * f.size + (f.over ? f.icon : 0) <= h, name);
  }
});

test('a name breaks between its words only: no line starts with the hyphen, none holds a bracket alone', () => {
  for (const name of ['hq-log (syslog)', 'muc-rtr', 'hq-core1', 'vr1 (virtual router)']) {
    for (let w = 60; w <= 200; w += 7) {
      const f = farName(name, w, 90, 40);
      if (f.lines.length > 1) assert.ok(f.lines.every((l) => /^[^\-)]/.test(l) && l.length > 1), JSON.stringify(f));
      if (!f.lines[0].endsWith('…')) assert.equal(f.lines.join('').replace(/ /g, ''), name.replace(/ /g, ''));
    }
  }
});

test('a long word is never broken inside: the name gets smaller, or is cut with an ellipsis', () => {
  // (as drawn before: "Carri / er PE", "(Secon / d floor)", "(Basem / ent)")
  for (const name of ['Carrier PE', 'Access point (Second floor)', 'Core switch (Basement)', 'Kerngeschäftsanwendung 12', 'a  b\u00a0supercalifragilistic', '\u{1f3ed} Carrier PE', 'Carrier \u{1f3ed} Kerngeschäft']) {
    const words = name.split(/[\s\-_/.:]+/);
    let several = 0;
    for (let w = 40; w <= 220; w += 5) {
      for (const h of [40, 70, 110]) {
        const f = farName(name, w, h, 40);
        if (f.lines.length > 1) several++;
        if (f.lines.length > 1) for (const l of f.lines) for (const part of l.split(/[\s\-_/.:]+/).filter((x) => x)) assert.ok(words.includes(part), `${name} at ${w}×${h}: ${JSON.stringify(f.lines)}`);
      }
    }
    assert.ok(several > 0, `${name}: some box takes it in several lines`);
  }
});

test('a name no box can hold is cut with an ellipsis; a limit-sized name stays fast', () => {
  const f = farName('x'.repeat(200), 80, 40, 40);
  assert.equal(f.lines.length, 1);
  assert.match(f.lines[0], /…$/);
  assert.ok(textWidth(f.lines[0], f.size) <= 80);
});

test('the names of one picture have one size: what nearly every box holds', () => {
  const boxes = [['core1', 208, 64], ['muc-sw', 150, 54], ['Lab switch', 150, 54], ['Control PC', 200, 110], ['hq-fw', 150, 150], ['Engineering workstation', 220, 140]];
  for (const k of [0.55, 0.39, 0.3]) {
    const most = 13 / k;
    const size = farSize(boxes.map(([n, w, h]) => nameRoom(n, w, h, most)), boxes.map(([n, w, h]) => nameRoom(n, w, h, most, true)), k);
    const drawn = boxes.map(([n, w, h]) => farName(n, w, h, size));
    const sizes = drawn.map((f) => f.size);
    assert.ok(size <= most && Math.max(...sizes) <= Math.min(...sizes) * 1.25, `${k}: ${sizes}`);
    assert.ok(Math.min(...sizes) * k >= 6.5, `${k}: ${sizes}`);
    assert.ok(drawn.every((f) => !f.lines[0].endsWith('…')));
  }
});

test('one box with a very long name does not make every other name hard to read', () => {
  const rooms = Array(19).fill(33).concat(7);
  const size = farSize(rooms, rooms, 0.39);
  assert.ok(size * 0.39 >= 8.5, String(size));
  assert.equal(farSize([], [], 0.5), 26, 'a picture without devices: the largest size');
  // many low boxes: the others stay close to them
  assert.ok(farSize(Array(10).fill(14).concat(Array(10).fill(33)), Array(20).fill(12), 0.2) <= 14 * 1.2);
});

test('a wire inside a host is interrupted where a far name stands on it, and nowhere else', () => {
  // (a dash pattern: drawn, left out, drawn …)
  const room = (x, y, w, h) => ({ x, y, w, h });
  const down = [[100, 0], [100, 60]];
  assert.equal(wireGaps(down, []), null);
  assert.equal(wireGaps(down, [room(120, 20, 80, 20)]), null, 'a name beside it');
  assert.equal(wireGaps(down, [room(100, 20, 80, 20)]), null, 'a name that only touches it');
  assert.equal(wireGaps(down, [room(50, 20, 100, 20)]), '20 20 21 0');
  assert.equal(wireGaps(down.slice().reverse(), [room(50, 10, 100, 20)]), '30 20 11 0');
  // two lines of one name: one gap; two names: two; round a corner the length counts on
  assert.equal(wireGaps(down, [room(50, 30, 100, 20), room(50, 15, 100, 20)]), '15 35 11 0');
  assert.equal(wireGaps(down, [room(50, 40, 100, 10), room(50, 10, 100, 10)]), '10 10 20 10 11 0');
  assert.equal(wireGaps([[0, 0], [100, 0], [100, 60]], [room(50, 20, 100, 20)]), '120 20 21 0');
});

const over = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

test('the titles of frames are as large as the names, at about one size, in the room at their frame\'s top edge', () => {
  const k = 0.3;
  const frames = [
    { name: 'House', box: { x: 0, y: 0, w: 900, h: 700 } },
    { name: 'First floor (above the basement)', box: { x: 26, y: 60, w: 300, h: 300 } },
    { name: 'Basement', box: { x: 400, y: 60, w: 460, h: 600 } },
  ];
  const boxes = [{ x: 52, y: 116, w: 240, h: 90 }, { x: 430, y: 116, w: 400, h: 200 }];
  const titles = farTitles(frames, boxes, k);
  assert.equal(titles.length, 3);
  const sizes = titles.map((t) => t.size);
  assert.ok(Math.max(...sizes) <= Math.min(...sizes) * 1.2, JSON.stringify(titles));
  titles.forEach((t, i) => {
    const b = frames[i].box;
    assert.ok(t.size * k >= 8.5 && t.size * k <= 13, `${t.size}`);
    assert.ok(!boxes.some((o) => over(t, o)), `${frames[i].name} stands on a box`);
    assert.ok(!titles.some((o, j) => j !== i && over(t, o)), `${frames[i].name} stands on another title`);
    assert.ok(t.x >= b.x && t.x + t.w <= b.x + b.w && b.y - t.y < t.h / 2, `${frames[i].name}: within its frame's sides, more than half of it inside`);
    assert.equal(t.lines.join(' '), frames[i].name, 'never cut');
  });
});

test('a frame without the room has a smaller title, never one smaller than from near; without any place it keeps the one it has', () => {
  // a box right under the title's ordinary place, another frame right above
  const tight = [{ name: 'Rack', box: { x: 0, y: 0, w: 200, h: 300 } }, { name: 'Above', box: { x: 0, y: -400, w: 200, h: 394 } }];
  const [t] = farTitles(tight, [{ x: 20, y: 30, w: 160, h: 200 }], 0.25);
  assert.ok(t && t.size >= 13 && t.size < 52, JSON.stringify(t));
  assert.ok(!over(t, { x: 20, y: 30, w: 160, h: 200 }) && !over(t, tight[1].box));
  assert.equal(farTitles([tight[0]], [{ x: -50, y: -50, w: 400, h: 200 }], 0.25)[0], null);
  assert.deepEqual(farTitles([], [], 0.25), []);
});

test('the titles of a large diagram are placed fast', () => {
  const frames = [];
  const boxes = [];
  for (let i = 0; i < 400; i++) {
    const [x, y] = [(i % 20) * 420, Math.floor(i / 20) * 420];
    frames.push({ name: `Rack ${i} with a rather long name (${i})`, box: { x, y, w: 400, h: 400 } });
    for (let j = 0; j < 5; j++) boxes.push({ x: x + 26, y: y + 56 + j * 66, w: 340, h: 50 });
  }
  const t0 = performance.now();
  const titles = farTitles(frames, boxes, 0.1);
  const ms = performance.now() - t0;
  assert.equal(titles.filter((t) => t).length, 400);
  assert.ok(ms < 1000, `${Math.round(ms)} ms`);
});
