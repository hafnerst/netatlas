// The Source port field of Send network packets with real input (headless
// Chrome; skipped without one): shown for TCP and UDP only and cleared with
// them, a port that is none blocks Send in Trace path's words, the typed port
// goes with the send, and it stays in the form until a prefill replaces it.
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
title: Source port
devices:
  - {id: cl, type: endpoint, interfaces: [{id: eth0, ip: 10.0.0.10/24}]}
  - {id: srv, type: server, simulation: {listening: "udp/443"}, interfaces: [{id: eth0, ip: 10.0.0.20/24}]}
links:
  - {id: l1, a: "cl:eth0", b: "srv:eth0"}
`;

const STATE = `(() => {
  const g = (id) => document.getElementById(id);
  return { shown: !g('sim-t-sport').closest('[data-row]').hidden, value: g('sim-t-sport').value, need: g('sim-t-need').textContent, send: !g('sim-t-send').disabled };
})()`;

test('Send network packets: the source port field', { skip, timeout: 120000 }, async () => {
  const page = await openPage(url, { width: 1440, height: 900 });
  const set = (id, v) => page.call((id, v) => { const e = document.getElementById(id); e.value = v; e.dispatchEvent(new Event('change')); return true; }, id, v);
  const st = () => page.eval(STATE);
  const typeInto = async (text) => {
    await page.eval(`(() => { const i = document.getElementById('sim-t-sport'); i.scrollIntoView({ block: 'center' }); i.focus(); i.value = ''; i.dispatchEvent(new Event('input')); return true; })()`);
    await page.type(text);
    await page.settle(60);
  };
  try {
    await page.settle(150);
    await page.eval(`localStorage.clear(), netatlas.loadText(${jsLiteral(MODEL)}, "send.yaml"), true`);
    await page.settle(150);
    await page.eval(`(() => { netatlas.startProtocolSimulation({ params: {} }); const c = netatlas.simController(); c.setPlaying(false); c.runTo(9000); c.refresh(true); c.sendTestFrom('cl'); return true; })()`);
    await page.settle(150);
    await set('sim-t-to', 'srv');
    await set('sim-t-kind', 'icmp');
    assert.equal((await st()).shown, false, 'ICMP has no ports');
    await set('sim-t-kind', 'udp');
    await page.eval(`(() => { const p = document.getElementById('sim-t-port'); p.value = '443'; p.dispatchEvent(new Event('input')); return true; })()`);
    assert.deepEqual(await st(), { shown: true, value: '', need: '', send: true });
    for (const bad of ['70000', 'abc']) {
      await typeInto(bad);
      assert.deepEqual(await st(), { shown: true, value: bad, need: 'Source port: a whole number from 1 to 65535', send: false });
    }
    await typeInto('40000');
    assert.equal((await st()).send, true);
    await page.click('#sim-t-send');
    await page.settle(150);
    const series = await page.eval(`netatlas.simController().snapshot(), document.getElementById('sim-t-msg').textContent`);
    assert.match(series, /udp\/443 from source port 40000/);
    // the form keeps it; another protocol without ports clears it
    assert.equal((await st()).value, '40000');
    await set('sim-t-kind', 'icmp');
    await set('sim-t-kind', 'udp');
    assert.equal((await st()).value, '');
    // a prefill from an analysis brings its port, and one without a port leaves none behind
    const prefill = (more) => page.eval(`netatlas.simController().prefillSend(${jsLiteral({ from: 'cl', to: 'srv', toIface: 'eth0', toAddr: '10.0.0.20', kind: 'udp', port: 443 })}), ${more ? `netatlas.simController().prefillSend(${jsLiteral({ from: 'cl', to: 'srv', toIface: 'eth0', toAddr: '10.0.0.20', kind: 'udp', port: 443, sport: 41000 })}), ` : ''}true`);
    await prefill(true);
    assert.equal((await st()).value, '41000');
    await prefill(false);
    assert.equal((await st()).value, '');
  } finally {
    await page.close();
  }
});
