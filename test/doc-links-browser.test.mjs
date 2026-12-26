// Several documentation links on one object, in the browser (headless
// Chrome/Edge/Chromium through the DevTools protocol; skipped without one),
// with real pointer and keyboard input, in both themes: a click on the
// stacked icon opens the menu of the links beside it; arrows and Enter open
// one (from the model, in a new tab); Esc and a press outside close it; its
// text is readable (no opacity); an empty link field offers the model's links.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { root, jsLiteral, OPEN_CATEGORIES } from './helpers.mjs';
import { findBrowser } from '../scripts/browser-selftest.mjs';
import { openPage } from '../scripts/cdp.mjs';

const url = pathToFileURL(join(root, 'build', 'netatlas-test.html')).href;
const skip = findBrowser() ? false : 'no Chromium-based browser found (set NETATLAS_BROWSER)';

const W = 'https://wiki.example/';
const MODEL = `netatlas: 1
doc_base: file:///srv/netdocs
devices:
  - id: a
    type: router
    doc:
      - runbooks/a.pdf
      - "${W}a"
    interfaces: [{id: e0, ip: 10.0.0.1/24}]
  - {id: b, type: router, doc: "${W}b", interfaces: [{id: e0, ip: 10.0.0.2/24}]}
  - id: c
    type: switch
    interfaces: [{id: p1}]
links:
  - {id: l1, a: "a:e0", b: "b:e0", doc: ["${W}b"]}
`;

/** relative luminance contrast of two CSS colours */
const CONTRAST = `(a, b) => { const lum = (c) => { const m = c.match(/\\d+(\\.\\d+)?/g).slice(0, 3).map(Number).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]; }; const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }`;

const ICON = '#canvas .doc-link.doc-multi .doc-box:not(.doc-back)';

for (const theme of ['light', 'dark']) {
  test(`${theme}: the icon of several links opens a menu of them beside it; keyboard, Esc, a press outside; readable; an empty link field suggests the model's links`, { skip, timeout: 240000 }, async () => {
    const page = await openPage(url, { width: 1280, height: 800 });
    try {
      await page.settle(150);
      await page.call(
        (text, theme) => {
          localStorage.clear();
          sessionStorage.clear();
          netatlas.theme.set(theme);
          netatlas.loadText(text, 'doc-multi.yaml', 'file');
          netatlas.setView('physical');
          netatlas.fit();
          window.__opened = [];
          window.open = (u, t, f) => {
            window.__opened.push([String(u), String(t), String(f)]);
            return null;
          };
          return true;
        },
        MODEL,
        theme,
      );
      await page.settle(250);
      assert.equal(await page.eval(`!!netatlas.session && netatlas.session.model.devices.length === 3`), true, 'the model opened');
      assert.equal(await page.eval(`document.querySelectorAll('#canvas .doc-link.doc-multi').length`), 1, 'one stacked icon (device a)');
      const menu = () =>
        page.eval(`(() => { const m = document.querySelector('.doc-menu[role="menu"]'); if (!m) return null; const r = m.getBoundingClientRect(); return { items: Array.from(m.querySelectorAll('[role="menuitem"]')).map((b) => ({ text: b.querySelector('.doc-menu-name').textContent, title: b.title })), focus: Array.from(m.querySelectorAll('[role="menuitem"]')).indexOf(document.activeElement), r: { x: r.left, y: r.top, w: r.width, h: r.height } }; })()`);
      // a click on the icon: the menu, beside it, the focus on its first entry; nothing is opened yet and nothing selected
      await page.click(ICON);
      let m = await menu();
      assert.ok(m, 'the menu is open');
      assert.deepEqual(m.items, [
        { text: 'a.pdf', title: 'file:///srv/netdocs/runbooks/a.pdf' },
        { text: 'wiki.example › a', title: W + 'a' },
      ]);
      assert.equal(m.focus, 0);
      const icon = await page.rect(ICON);
      assert.ok(Math.abs(m.r.x - icon.x) < 40 && (Math.abs(m.r.y - (icon.y + icon.h)) < 12 || Math.abs(m.r.y + m.r.h - icon.y) < 12), `beside the icon: ${JSON.stringify({ m: m.r, icon })}`);
      assert.deepEqual(await page.eval(`window.__opened`), []);
      assert.equal(await page.eval(`netatlas.session.state.selected || null`), null);
      // readable in this theme: the entries' text is drawn in a colour with contrast, never faded with opacity
      const look = await page.eval(`(() => { const m = document.querySelector('.doc-menu'); const n = m.querySelector('.doc-menu-name'); let op = 1; for (let e = n; e; e = e.parentElement) op *= Number(getComputedStyle(e).opacity); return { fg: getComputedStyle(n).color, bg: getComputedStyle(m).backgroundColor, op }; })()`);
      assert.equal(look.op, 1);
      const c = await page.eval(`(${CONTRAST})(${jsLiteral(look.fg)}, ${jsLiteral(look.bg)})`);
      assert.ok(c >= 4.5, `menu text contrast ${c}`);
      // the keyboard: Arrow Down, then Enter opens that link in a new tab, without opener
      await page.key('ArrowDown', 'ArrowDown', 40);
      m = await menu();
      assert.equal(m.focus, 1);
      await page.key('Enter', 'Enter', 13);
      assert.deepEqual(await page.eval(`window.__opened`), [[W + 'a', '_blank', 'noopener,noreferrer']]);
      assert.equal(await menu(), null, 'closed after the choice');
      // Esc closes it; a press outside closes it; neither opens anything
      await page.click(ICON);
      assert.ok(await menu());
      await page.key('Escape', 'Escape', 27);
      assert.equal(await menu(), null);
      await page.click(ICON);
      assert.ok(await menu());
      const cv = await page.rect('#canvas');
      await page.mouse('mouseMoved', cv.x + 8, cv.y + cv.h - 8);
      await page.mouse('mousePressed', cv.x + 8, cv.y + cv.h - 8, 'left');
      await page.mouse('mouseReleased', cv.x + 8, cv.y + cv.h - 8, 'left');
      await page.settle();
      assert.equal(await menu(), null);
      assert.equal((await page.eval(`window.__opened`)).length, 1);
      // a single link's icon still opens at once
      await page.click('#canvas .doc-link[data-doc-of="device:b"] .doc-box');
      assert.deepEqual((await page.eval(`window.__opened`))[1], [W + 'b', '_blank', 'noopener,noreferrer']);
      assert.equal(await menu(), null);
      // an empty link field: a click shows the model's links, the most used first; Arrow Down and Enter choose one
      await page.eval(`${OPEN_CATEGORIES}, netatlas.select('device:c'), netatlas.showTab('edit'), true`);
      await page.settle(150);
      await page.click('#side-body input[data-t="doc-link"]');
      const sug = await page.eval(`Array.from(document.querySelectorAll('#side-body .doc-suggest [role="option"]')).map((o) => o.title)`);
      assert.deepEqual(sug, [W + 'b', W + 'a', 'file:///srv/netdocs/runbooks/a.pdf']);
      assert.equal(await page.eval(`document.activeElement.getAttribute('aria-expanded')`), 'true');
      await page.key('ArrowDown', 'ArrowDown', 40);
      await page.key('Enter', 'Enter', 13);
      await page.settle(100);
      assert.deepEqual(await page.eval(`netatlas.mdoc.docLinks(['devices', 2, 'doc'])`), [W + 'b']);
      assert.match(await page.eval(`netatlas.mdoc.exportText()`), /id: c\n {4}type: switch\n {4}doc:\n {6}- "?https:\/\/wiki\.example\/b"?\n/);
    } finally {
      await page.close();
    }
  });
}
