// The Source port field of Trace path with real input (headless Chrome; skipped without one): typed beside the service it
// decides a row by source port; left empty the answer is open and names the field; a port that is none is refused there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { root, rowPolicy, jsLiteral } from './helpers.mjs';
import { findBrowser } from '../scripts/browser-selftest.mjs';
import { openPage } from '../scripts/cdp.mjs';

const url = pathToFileURL(join(root, 'build', 'netatlas-test.html')).href;
const skip = findBrowser() ? false : 'no Chromium-based browser found (set NETATLAS_BROWSER)';

const MODEL = `netatlas: 1
title: Source port
devices:
  - {id: cl, type: endpoint, interfaces: [{id: eth0, ip: 10.0.0.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.0.0.1}]}
  - id: fw
    type: firewall
    interfaces: [{id: a, ip: 10.0.0.1/24}, {id: b, ip: 10.1.0.1/24}]
${rowPolicy('deny', [{ 'p-type': 'TCP', 's-port': '40000', 'd-port': '443', action: 'ACCEPT' }])}  - {id: srv, type: server, simulation: {listening: "tcp/443"}, interfaces: [{id: eth0, ip: 10.1.0.20/24}], routes: [{prefix: 0.0.0.0/0, via: 10.1.0.1}]}
links:
  - {id: l1, a: "cl:eth0", b: "fw:a"}
  - {id: l2, a: "fw:b", b: "srv:eth0"}
`;

async function waitReady(page) {
  for (let i = 0; i < 100; i++) {
    await new Promise((r) => setTimeout(r, 100));
    try {
      if (await page.eval(`document.readyState === 'complete' && !!window.netatlas`)) return;
    } catch (e) {
      /* navigating */
    }
  }
}

test('Trace path: the source port decides a row by it; empty it names the field; no port is refused at the field', { skip, timeout: 120000 }, async () => {
  const page = await openPage(url, { width: 1440, height: 900 });
  try {
    await waitReady(page);
    await page.eval(`localStorage.clear(), netatlas.loadText(${jsLiteral(MODEL)}, "sport.yaml"), true`);
    await page.settle(150);
    await page.eval(`document.getElementById('canvas').focus(), true`);
    await page.key('t', 'KeyT', 84);
    await page.settle(150);
    await page.eval(`netatlas.setTraceForm({ from: 'cl', to: 'srv', service: 'tcp/443' }), true`);
    const ask = async (port) => {
      await page.eval(`(() => { const i = document.getElementById('trace-sport'); i.focus(); i.value = ''; i.dispatchEvent(new Event('input')); return true; })()`);
      if (port) await page.type(port);
      await page.key('Enter', 'Enter', 13);
      await page.settle(200);
      return page.eval(`({ value: document.getElementById('trace-sport').value, bad: document.getElementById('trace-sport').getAttribute('aria-invalid'), active: document.activeElement.id, error: (document.getElementById('trace-error') || {}).textContent || '', headline: netatlas.currentTrace() ? netatlas.currentTrace().check.headline : '' })`);
    };
    const open = await ask('');
    assert.match(open.headline, /^Indeterminate: .*give the Source port in Trace path/, JSON.stringify(open));
    const ok = await ask('40000');
    assert.match(ok.headline, /^Reachable/, JSON.stringify(ok));
    assert.equal(ok.value, '40000');
    assert.match(await page.eval(`document.getElementById('diag-question').textContent`), /from source port 40000/);
    const bad = await ask('70000');
    assert.deepEqual([bad.bad, bad.active], ['true', 'trace-sport'], JSON.stringify(bad));
    assert.match(bad.error, /from 1 to 65535/);
    // said once, at its own field
    assert.deepEqual(await page.eval(`({ errors: document.querySelectorAll('#trace-error').length, invalid: [...document.querySelectorAll('#ws-an-left [aria-invalid]')].map((x) => x.id) })`), { errors: 1, invalid: ['trace-sport'] });
    // swapped ends: the port was the other end's
    await page.click('#trace-swap');
    assert.equal(await page.eval(`document.getElementById('trace-sport').value`), '');
  } finally {
    await page.close();
  }
});
