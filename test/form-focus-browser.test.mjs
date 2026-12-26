// The keyboard goes to a field of the Edit form from outside it (headless
// Chrome/Edge/Chromium through the DevTools protocol; skipped without one):
// the folds around the field open first, because a closed fold refuses the
// focus silently. Enable a protocol, a problem of the Problems tab, the
// parts of a cable and Port placement; the fold stays open on the next render.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { root, jsLiteral } from './helpers.mjs';
import { findBrowser } from '../scripts/browser-selftest.mjs';
import { openPage } from '../scripts/cdp.mjs';

const url = pathToFileURL(join(root, 'build', 'netatlas-test.html')).href;
const skip = findBrowser() ? false : 'no Chromium-based browser found (set NETATLAS_BROWSER)';

const MODEL = `netatlas: 1
devices:
  - {id: r1, type: router, interfaces: [{id: e0, ip: 10.0.0.1/24}]}
  - {id: r2, type: router, interfaces: [{id: e0, ip: 10.0.0.2/24}], routes: [{prefix: 10.9.0.0/16, via: 10.0.0.999}]}
  - {id: sw, type: switch, interfaces: [{id: p1, vlans: 1}]}
links:
  - {id: l1, a: "r1:e0", b: "r2:e0"}
`;

test('a field in a closed fold: its folds open, it has the focus, and the fold stays open', { skip, timeout: 180000 }, async () => {
  const page = await openPage(url, { width: 1440, height: 900 });
  try {
    await page.eval(`localStorage.clear(), sessionStorage.clear(), netatlas.loadText(${jsLiteral(MODEL)}, 'focus.yaml', 'file'), netatlas.showTab('edit'), true`);
    await page.settle(250);
    assert.equal(await page.eval(`netatlas.mdoc.entities('device').length`), 3, 'the model opened');
    const active = () => page.eval(`(() => { const a = document.activeElement; return { t: a.getAttribute('data-t') || '', act: a.getAttribute('data-act') || '', p: a.getAttribute('data-p') || '', inside: !!a.closest('#side-body'), closed: !!(a.parentElement && a.parentElement.closest('details:not([open])')), seen: a.getClientRects().length > 0 }; })()`);
    const ok = (a) => assert.deepEqual([a.inside, a.closed, a.seen], [true, false, true], JSON.stringify(a));

    // Enable a protocol: in the Routing category, folded
    await page.eval(`netatlas.select('device:r1'), true`);
    await page.settle();
    assert.equal(await page.eval(`document.querySelector('#side-body [data-off-rows="protocols"] [role="switch"]').closest('details').open`), false, 'folded before');
    await page.eval(`netatlas.openEnableProtocol(), true`);
    await page.settle();
    let a = await active();
    assert.equal(a.act, 'enable-service');
    ok(a);
    await page.eval(`netatlas.renderSide(), true`);
    await page.settle();
    assert.equal(await page.eval(`document.querySelector('#side-body [data-off-rows="protocols"] [role="switch"]').closest('details').open`), true, 'open after the next render');

    // a Layer 2 switch: the reason names the choice its form has
    await page.eval(`netatlas.select('device:sw'), true`);
    assert.equal(await page.eval(`netatlas.protocolTargetBlocked()`), 'Requires Layer 3: sw is a Layer 2 switch (make it a Layer 3 switch in its Edit tab first)');

    // a problem: its field, in a route's card in the folded Routing category
    const n = await page.eval(`netatlas.mdoc.errors.findIndex((i) => /via/.test(i.path + i.message))`);
    assert.ok(n >= 0, 'the wrong next hop is a problem');
    await page.eval(`netatlas.gotoIssue(${n}), true`);
    await page.settle();
    a = await active();
    assert.match(a.p, /"routes",0,"via"\]$/);
    ok(a);

    // a cable's parts
    await page.eval(`netatlas.makeCableMenu ? (netatlas.cableMenu = netatlas.makeCableMenu(), netatlas.cableMenu.host.editParts('l1')) : null, true`);
    await page.settle();
    ok(await active());
    assert.equal(await page.eval(`!!document.activeElement.closest('[data-group="parts"]')`), true);
  } finally {
    await page.close();
  }
});
