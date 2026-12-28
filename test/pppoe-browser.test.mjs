// On screen (skipped without a browser), the private house: the DSL router's port by PPPoE in the Edit form (the switch,
// the login, the password never shown), and in the simulation its address in the diagram, the provider's sessions and
// Reconnect, from the port's menu and from Interface actions.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { root } from './helpers.mjs';
import { findBrowser } from '../scripts/browser-selftest.mjs';
import { openPage } from '../scripts/cdp.mjs';

const url = pathToFileURL(join(root, 'build', 'netatlas-test.html')).href;
const skip = findBrowser() ? false : 'no Chromium-based browser found (set NETATLAS_BROWSER)';
const CARD = `document.querySelector('#side-body details.card[data-iface="wan"]')`;
const LINE = `Array.from(document.querySelectorAll('#canvas [data-ref="iface:dsl-router:wan"] text, #canvas [data-ref="iface:dsl-router:wan"]')).map((t) => t.textContent).join('|')`;

test('PPPoE: the form, the address in the diagram, the sessions and Reconnect', { skip, timeout: 240000 }, async () => {
  const page = await openPage(url, { width: 1440, height: 900 });
  try {
    await page.settle(150);
    await page.eval(`localStorage.clear(), sessionStorage.clear(), netatlas.loadExampleNamed('private-house.yaml'), netatlas.setView('physical'), netatlas.fit(), true`);
    await page.settle(150);
    assert.equal(await page.eval(`netatlas.mdoc.result.model.devices.length > 5`), true, 'the example is open');

    // the Edit form
    await page.eval(`netatlas.select('iface:dsl-router:wan'), document.querySelectorAll('#side-body details').forEach((d) => { d.open = true; }), true`);
    await page.settle(150);
    const form = () => page.eval(`(() => { const c = ${CARD}; const sw = (a) => { const b = c.querySelector('[data-act="' + a + '"]'); return b ? b.getAttribute('aria-checked') : null; }; const login = Array.from(c.querySelectorAll('[data-pppoe-login]')); return { ppp: sw('pppoe'), dhcp: sw('dhcp'), user: login.length ? login[0].querySelector('input').value : null, text: login.map((x) => x.textContent).join(' '), inset: login.map((x) => Math.round(x.getBoundingClientRect().left - c.getBoundingClientRect().left)).filter((x) => x < 8).length, html: c.innerHTML.includes('dsl-login') }; })()`);
    const f = await form();
    assert.equal(f.ppp, 'true');
    assert.equal(f.dhcp, 'false');
    assert.equal(f.user, 'house@provider.example');
    assert.match(f.text, /set \(a reference\)/);
    assert.equal(f.inset, 0, 'the login’s fields are set in like the card’s others');
    assert.equal(f.html, false, 'the reference itself is not in the form');
    // off, and back with one Undo
    await page.eval(`${CARD}.querySelector('[data-act="pppoe"]').click(), true`);
    await page.settle(150);
    const off = await page.eval(`(() => { const i = netatlas.mdoc.result.model.index.interfaces.get('dsl-router:wan'); return { ppp: !!i.pppoe, sw: ${CARD}.querySelector('[data-act="pppoe"]').getAttribute('aria-checked') }; })()`);
    assert.deepEqual(off, { ppp: false, sw: 'false' });
    await page.eval(`netatlas.undo(), true`);
    await page.settle(150);
    assert.equal(await page.eval(`netatlas.mdoc.result.model.index.interfaces.get('dsl-router:wan').pppoe.username`), 'house@provider.example');

    // the simulation
    await page.eval(`(() => { netatlas.startProtocolSimulation({ params: {} }); const c = netatlas.simController(); c.setPlaying(false); c.runTo(60000); c.refresh(true); return true; })()`);
    await page.settle(150);
    assert.match(await page.eval(LINE), /203\.0\.113\.10\/32 \(PPPoE\)/);
    assert.equal(await page.eval(`netatlas.simController().showTable('pppoe', 'isp')`), true);
    await page.settle(100);
    assert.match(await page.eval(`document.body.innerText`), /PPPoE sessions of isp[\s\S]*203\.0\.113\.10[\s\S]*dsl-router/);

    // Interface actions
    const ne = await page.eval(`(() => { const t = document.getElementById('sim-ne-iface-toggle') || document.querySelector('[id^="sim-ne-"][id*="if"]'); if (t && t.getAttribute('aria-expanded') !== 'true') t.click(); const set = (id, v) => { const e = document.getElementById(id); e.value = v; e.dispatchEvent(new Event('change')); }; set('sim-i-dev', 'dsl-router'); set('sim-i-if', 'lan'); const hidden = document.getElementById('sim-i-reconnect').hidden; set('sim-i-if', 'wan'); const b = document.getElementById('sim-i-reconnect'); return { hidden, shown: !b.hidden && !b.disabled, state: document.getElementById('sim-i-state').textContent }; })()`);
    assert.equal(ne.hidden, true, 'no Reconnect at a port without PPPoE');
    assert.equal(ne.shown, true);
    assert.match(ne.state, /PPPoE session with isp/);
    await page.eval(`document.getElementById('sim-i-reconnect').click(), true`);
    await page.settle(60);
    assert.doesNotMatch(await page.eval(LINE), /203\.0\.113\./, 'the address is gone at once');
    await page.eval(`(() => { const c = netatlas.simController(); c.runTo(c.t + 5000); c.refresh(true); return true; })()`);
    await page.settle(100);
    assert.match(await page.eval(LINE), /203\.0\.113\.11\/32 \(PPPoE\)/);
    assert.equal(await page.eval(`(() => { netatlas.simController().reconnect('dsl-router', 'wan'); const c = netatlas.simController(); c.runTo(c.t + 5000); c.refresh(true); return c.sim.leases().find((l) => l.dev === 'dsl-router').text; })()`), '203.0.113.12/32');
    assert.deepEqual(page.errors || [], []);
  } finally {
    await page.close();
  }
});
