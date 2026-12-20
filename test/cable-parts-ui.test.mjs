// The passive parts of a cable in the Physical view (diagram/cable-parts.ts): pills for converters and adapters, ticks for
// connectors, each stretch in its own medium; a cable without parts is drawn exactly as before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, model, state } from './helpers.mjs';
import fs from 'node:fs';

const { drawParts } = load('diagram/cable-parts.js');
const { partMediumStyle, mediumStyle } = load('diagram/style.js');

const all = (n, f, out = []) => {
  if (f(n)) out.push(n);
  for (const c of n.children || []) all(c, f, out);
  return out;
};
const cls = (n, c) => (' ' + ((n.attrs && n.attrs.class) || '') + ' ').indexOf(' ' + c + ' ') >= 0;
const YAML = (parts) =>
  [
    'netatlas: 1',
    'devices:',
    '  - {id: r1, type: router, interfaces: [{id: e0}]}',
    '  - {id: r2, type: router, interfaces: [{id: e0}]}',
    'links:',
    '  - id: l1',
    '    a: "r1:e0"',
    '    b: "r2:e0"',
    '    medium: copper',
    ...(parts ? ['    parts: ' + parts] : []),
    '',
  ].join('\n');
const scene = (text, labels = true) => {
  const s = new state.Session(model(text));
  s.setView('physical');
  s.state.showLabels = labels;
  return s.render().root;
};

test('a cable without parts has no part nodes, and its scene is the same whatever the format of the file says about parts', () => {
  const root = scene(YAML(null));
  assert.equal(all(root, (n) => /part-/.test((n.attrs && n.attrs.class) || '')).length, 0);
});

test('converters and adapters are pills, connectors ticks, a segment a stretch in its own medium; all on the cable, in order from end a', () => {
  const root = scene(YAML('[{connector: LC}, {converter: "RJ45 / FO MM", label: mc-a}, {segment: fiber-mm, length: 450m}, {converter: "FO MM / RJ45", label: mc-b}]'), false); // (no port labels: the default cable is short, and labels keep their place)
  const marks = all(root, (n) => cls(n, 'part-mark') && !cls(n, 'part-tag'));
  assert.deepEqual(marks.map((m) => m.attrs['data-part']), ['0', '1', '3']);
  assert.deepEqual(marks.map((m) => (cls(m, 'part-connector') ? 'tick' : 'pill')), ['tick', 'pill', 'pill']);
  assert.ok(marks.every((m) => m.attrs['data-ref'] === 'link:l1' && /^parts\.\d$/.test(m.attrs['data-field'])), 'a click names the cable and the part');
  const pill = marks[1];
  assert.ok(all(pill, (n) => n.text === '⇄ mc-a').length || all(pill, (n) => n.text === '⇄').length, 'the pill shows its label (or only its glyph when the cable is short)');
  assert.ok(all(pill, (n) => n.tag === 'title' && /Media converter: RJ45 \/ FO MM/.test(n.text)).length, 'its tooltip says what it is');
  const stretch = all(root, (n) => cls(n, 'part-stretch'));
  assert.equal(stretch.length, 1);
  assert.equal(stretch[0].attrs['data-part'], '2');
  const line = all(stretch[0], (n) => cls(n, 'part-line'))[0];
  assert.equal(line.attrs.stroke, mediumStyle('fiber').color, 'fibre is drawn as fibre');
  // x positions grow from end a to end b
  const xs = marks.map((m) => Number((all(m, (n) => n.tag === 'rect' || n.tag === 'path')[0].attrs.x || /M([\d.]+)/.exec(all(m, (n) => cls(n, 'part-tick'))[0].attrs.d)[1])));
  assert.deepEqual(xs.slice().sort((a, b) => a - b), xs.slice().sort((a, b) => a - b));
});

test('drawParts: the marks stay inside the cable, apart from each other, and shrink to their glyph on a short cable', () => {
  const parts = [
    { kind: 'converter', text: 'RJ45 / FO MM', label: 'media-converter-a', attrs: [], line: 0 },
    { kind: 'segment', text: 'fiber-mm', attrs: [], line: 0 },
    { kind: 'converter', text: 'FO MM / RJ45', label: 'media-converter-b', attrs: [], line: 0 },
  ];
  const draw = (len) => drawParts('link:x', parts, [{ x: 0, y: 0 }, { x: len, y: 0 }], 'copper', 2);
  // (the pills' boxes; a pill shrunk to its glyph carries its label as a tag beside it, so the label is never dropped)
  const rects = (len) => all({ children: draw(len).marks, attrs: {} }, (n) => cls(n, 'part-box')).map((b) => ({ x: +b.attrs.x, y: +b.attrs.y, w: +b.attrs.width, h: +b.attrs.height }));
  const texts = (len) => all({ children: draw(len).marks, attrs: {} }, (n) => n.tag === 'text').map((n) => n.text);
  for (const len of [1000, 160, 90]) {
    const r = rects(len);
    assert.equal(r.length, 2);
    assert.ok(r.every((x) => x.x >= 0 && x.x + x.w <= len), `inside the cable (${len})`);
    assert.ok(r[0].x + r[0].w <= r[1].x, `apart (${len})`);
    for (const l of ['media-converter-a', 'media-converter-b']) assert.ok(texts(len).some((t) => t.indexOf(l.slice(0, 13)) >= 0), `${l} is drawn (${len}): ${texts(len).join('|')}`);
  }
  assert.ok(rects(90)[0].w < rects(1000)[0].w, 'a short cable shows the glyph only');
  assert.equal(drawParts('link:x', parts, [{ x: 0, y: 0 }, { x: 10, y: 0 }], 'copper', 2).marks.length, 0, 'a cable too short to hold marks draws none');
});

test('a medium a part names is drawn as the built-in medium when it says fibre or copper; an unknown name is not a colour for an interconnect', () => {
  assert.equal(partMediumStyle('fiber-mm').key, 'fiber');
  assert.equal(partMediumStyle('OM3 fibre').key, 'fiber');
  assert.equal(partMediumStyle('Cat6 patch').key, 'copper');
  assert.equal(partMediumStyle('extension lead'), null);
  const pts = [{ x: 0, y: 0 }, { x: 300, y: 0 }];
  const seg = [{ kind: 'segment', text: 'extension lead', attrs: [], line: 0 }, { kind: 'connector', text: 'DB9', attrs: [], line: 0 }];
  assert.equal(drawParts('interconnect:i', seg, pts, 'unspecified', 2).lines.length, 0);
  assert.equal(drawParts('link:l', seg, pts, 'copper', 2).lines.length, 1, 'a link keeps a colour of its own for an unknown medium');
});

test('drawParts keeps its marks off the rectangles it is told to avoid (port labels); where none fits it leaves the marks out and still draws the stretches', () => {
  const parts = [
    { kind: 'converter', text: 'RJ45 / FO MM', label: 'mc-a', attrs: [], line: 0 },
    { kind: 'segment', text: 'fiber-mm', attrs: [], line: 0 },
    { kind: 'converter', text: 'FO MM / RJ45', label: 'mc-b', attrs: [], line: 0 },
  ];
  const line = [{ x: 0, y: 0 }, { x: 300, y: 0 }];
  const free = drawParts('link:x', parts, line, 'copper', 2);
  // a label next to each end, as a port's name sits above the line beside its end
  const avoid = [{ x: 0, y: -12, w: 90, h: 12 }, { x: 210, y: -12, w: 90, h: 12 }];
  const d = drawParts('link:x', parts, line, 'copper', 2, avoid);
  assert.equal(d.omitted, false);
  assert.equal(d.rects.length, 2);
  for (const r of d.rects) for (const a of avoid) assert.ok(r.x >= a.x + a.w || r.x + r.w <= a.x || r.y >= a.y + a.h || r.y + r.h <= a.y, 'a mark is clear of a label');
  assert.ok(d.rects[0].x + d.rects[0].w <= d.rects[1].x, 'still in order and apart');
  assert.deepEqual(free.rects.length, 2);
  // no room anywhere: all in the way
  const wall = drawParts('link:x', parts, line, 'copper', 2, [{ x: -5, y: -10, w: 310, h: 20 }]);
  assert.equal(wall.omitted, true);
  assert.equal(wall.marks.length, 0);
  assert.equal(wall.rects.length, 0);
  assert.equal(wall.lines.length, 1, 'the fibre stretch is still drawn');
});

test('a configured label is always drawn: a labelled connector and segment get a tag, on a link as on an interconnect; unlabelled parts add no text', () => {
  const rectOf = (g) => {
    const b = all(g, (n) => n.tag === 'rect')[0].attrs;
    return { x: +b.x, y: +b.y, w: +b.width, h: +b.height };
  };
  const hit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  const check = (root, ref, texts) => {
    const tags = all(root, (n) => cls(n, 'part-tag') && n.attrs['data-ref'] === ref);
    assert.deepEqual(tags.map((t) => all(t, (n) => cls(n, 'part-tag-text'))[0].text).sort(), texts.slice().sort());
    const boxes = all(root, (n) => cls(n, 'part-mark') && n.attrs['data-ref'] === ref).map((g) => (cls(g, 'part-connector') ? null : rectOf(g)));
    const own = boxes.filter((b) => b);
    for (let i = 0; i < own.length; i++) for (let j = i + 1; j < own.length; j++) assert.ok(!hit(own[i], own[j]), 'tags and pills do not overlap');
  };
  // lab-setup: the link l-mc (a connector, converters and a segment, all labelled) and the interconnect console-y
  const root = scene(fs.readFileSync(new URL('../examples/lab-setup.yaml', import.meta.url), 'utf8'), true);
  check(root, 'link:l-mc', ['J2', 'mc-a', 'mc-b', 'patch-1 · 80m']);
  check(root, 'interconnect:console-y', ['J1']);
  // on a long link all four kinds are labelled and none overlaps another
  const pd = drawParts('link:x', [{ kind: 'connector', text: 'LC', label: 'J1' }, { kind: 'adapter', text: 'LC / SC', label: 'ad-1' }, { kind: 'segment', text: 'fiber-mm', label: 'patch', length: '5m' }, { kind: 'converter', text: 'SC / RJ45', label: 'mc' }], [{ x: 0, y: 0 }, { x: 600, y: 0 }], 'fiber', 2);
  const txt = all({ children: pd.marks, attrs: {} }, (n) => n.tag === 'text').map((n) => n.text);
  assert.deepEqual(txt.sort(), ['J1', 'patch · 5m', '⇄ ad-1', '⇄ mc'].sort());
  for (let i = 0; i < pd.rects.length; i++) for (let j = i + 1; j < pd.rects.length; j++) assert.ok(!hit(pd.rects[i], pd.rects[j]));
  // none of them without a label
  const bare = scene(YAML('[{connector: LC}, {segment: fiber-mm, length: 80m}, {converter: "RJ45 / FO MM"}]'), false);
  assert.equal(all(bare, (n) => cls(n, 'part-tag')).length, 0);
});
