// The device export's dialog and the finding about unfiltered traffic to the device, in the browser (skipped without
// one): what the file leaves out is grouped, and the finding leads to the button that adds a filter group.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { root } from './helpers.mjs';
import { findBrowser } from '../scripts/browser-selftest.mjs';
import { openPage } from '../scripts/cdp.mjs';

const url = pathToFileURL(join(root, 'build', 'netatlas-test.html')).href;
const skip = findBrowser() ? false : 'no Chromium-based browser found (set NETATLAS_BROWSER)';

const PORTS = Array.from({ length: 10 }, (_x, i) => `      - {id: Gi0/${i}, ip: [10.0.${i}.1/24, "2001:db8:${i}::1/64"], ipv6_ra: {prefixes: ["2001:db8:${i}::/64"]}}`).join('\n');
const MODEL = `netatlas: 1
devices:
  - id: fw1
    type: firewall
    policy: {enabled: true, default_action: deny}
    dns_names: [{name: fw.example.net, interfaces: [Gi0/0]}]
    interfaces:
${PORTS}
`;

test('the export dialog groups what is left out; the finding leads to "+ filter group"', { skip }, async () => {
  for (const [width, height, theme] of [[1440, 900, 'dark'], [390, 800, 'light']]) {
    const page = await openPage(url, { width, height });
    const at = `${width} px, ${theme}`;
    try {
      await page.settle(150);
      const loaded = await page.call((text, th) => { netatlas.theme.set(th); return netatlas.loadText(text, 'fw.yaml', 'file').ok; }, MODEL, theme);
      assert.equal(loaded, true, 'the model opens');

      await page.call(() => { void netatlas.exportDeviceConfig('fw1'); return true; });
      await page.settle(200);
      const dlg = await page.call(() => {
        const m = document.querySelector('#modal');
        const areas = Array.from(m.querySelectorAll('#dc-not > details'));
        const ports = areas.find((x) => /^Interfaces/.test(x.firstElementChild.textContent));
        ports.open = true;
        const line = Array.from(ports.querySelectorAll('li')).find((x) => /advertisements/.test(x.textContent));
        const box = m.querySelector('#dc-not');
        const out = { titles: areas.map((x) => x.firstElementChild.textContent), paths: line.querySelectorAll('code').length, wide: box.scrollWidth > box.clientWidth, bottom: m.getBoundingClientRect().bottom <= innerHeight, download: !!m.querySelector('[data-value="download"]') };
        m.querySelector('[data-value="cancel"]').click();
        return out;
      });
      assert.ok(dlg.titles.some((x) => /^Interfaces and VLANs \(\d+\)$/.test(x)) && dlg.titles.some((x) => /^Services \(\d+\)$/.test(x)), at + ' ' + JSON.stringify(dlg));
      assert.equal(dlg.paths, 10, at + ': one reason, one line, all ten ports');
      assert.deepEqual([dlg.wide, dlg.bottom, dlg.download], [false, true, true], at + ' ' + JSON.stringify(dlg));
      await page.settle(150);

      const went = await page.call(() => {
        const d = netatlas.mdoc;
        const n = d.errors.concat(d.warnings, d.findings).findIndex((x) => x.check === 'firewall-device-unfiltered');
        if (n >= 0) netatlas.gotoIssue(n);
        return n;
      });
      assert.ok(went >= 0, 'the check firewall-device-unfiltered reports the firewall');
      await page.settle(500);
      const focus = await page.call(() => {
        const a = document.activeElement;
        const r = a.getBoundingClientRect();
        return { what: a.getAttribute('data-what'), seen: r.height > 0 && r.top >= 0 && r.bottom <= innerHeight, message: !!document.querySelector('#side-body [data-np-groups] [data-shown-issue]') };
      });
      assert.deepEqual(focus, { what: 'filter group', seen: true, message: true }, at);
    } finally {
      await page.close();
    }
  }
});

test('the link of a finding compares its path as text: a quote in a key neither throws nor selects another field', { skip }, async () => {
  const page = await openPage(url, { width: 1280, height: 850 });
  try {
    await page.settle(150);
    const go = async (key) => {
      const text = `netatlas: 1\ndevices:\n  - id: fw1\n    type: firewall\n    policy: {enabled: true, default_action: deny, "${key}": 1}\n    interfaces: [{id: e0, ip: 10.0.0.1/24}]\n`;
      return page.call((t) => {
        const loaded = netatlas.loadText(t, 'q.yaml', 'file').ok;
        const n = netatlas.mdoc.errors.findIndex((e) => e.path.startsWith('devices.fw1.policy.'));
        if (document.activeElement) document.activeElement.blur();
        let threw = '';
        try { netatlas.gotoIssue(n); } catch (e) { threw = e.message; }
        return { loaded, found: n >= 0, threw, fields: document.querySelectorAll('#side-body input').length > 0, focus: document.activeElement.getAttribute('data-p') };
      }, text);
    };
    for (const key of ["z'", "a'],#side-body input:not([zz="]) assert.deepEqual(await go(key), { loaded: true, found: true, threw: '', fields: true, focus: null }, key);
  } finally {
    await page.close();
  }
});
