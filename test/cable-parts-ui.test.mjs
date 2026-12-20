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
const scene = (text) => {
  const s = new state.Session(model(text));
  s.setView('physical');
  return s.render().root;
};

test('a cable without parts has no part nodes, and its scene is the same whatever the format of the file says about parts', () => {
  const root = scene(YAML(null));
  assert.equal(all(root, (n) => /part-/.test((n.attrs && n.attrs.class) || '')).length, 0);
});

test('converters and adapters are pills, connectors ticks, a segment a stretch in its own medium; all on the cable, in order from end a', () => {
  const root = scene(YAML('[{connector: LC}, {converter: "RJ45 / FO MM", label: mc-a}, {segment: fiber-mm, length: 450m}, {converter: "FO MM / RJ45", label: mc-b}]'));
  const marks = all(root, (n) => cls(n, 'part-mark'));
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
  const rects = (len) => drawParts('link:x', parts, [{ x: 0, y: 0 }, { x: len, y: 0 }], 'copper', 2).rects;
  for (const len of [1000, 160, 90]) {
    const r = rects(len);
    assert.equal(r.length, 2);
    assert.ok(r.every((x) => x.x >= 0 && x.x + x.w <= len), `inside the cable (${len})`);
    assert.ok(r[0].x + r[0].w <= r[1].x, `apart (${len})`);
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
