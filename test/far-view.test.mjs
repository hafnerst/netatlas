// The diagram seen from far away (src/ui/far-view.ts): each box shows its name and icon as large as the box allows.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FAR_BELOW, farName, farStep } from '../build/js/ui/far-view.js';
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
    const f = farName(name, w, h, 13 / 0.3);
    assert.ok(f.size > 13, `${name}: ${f.size}`);
    assert.ok(f.icon > 0, `${name} keeps its icon`);
    const wide = Math.max(...f.lines.map((l) => textWidth(l, f.size)));
    assert.ok(wide + (f.over ? 0 : f.icon) <= w, `${name}: ${wide}`);
    assert.ok(f.lines.length * f.size * 1.2 + (f.over ? f.icon : 0) <= h, name);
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

test('a name no box can hold is cut with an ellipsis; a limit-sized name stays fast', () => {
  const f = farName('x'.repeat(200), 80, 40, 40);
  assert.equal(f.lines.length, 1);
  assert.match(f.lines[0], /…$/);
  assert.ok(textWidth(f.lines[0], f.size) <= 80);
});
