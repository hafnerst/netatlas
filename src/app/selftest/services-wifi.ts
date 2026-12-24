// Self-test section "services-wifi" (src/app/selftest.ts runs it; "#selftest=services-wifi" runs it alone).
import { contrast } from '../../diagram/palette';
import { search } from '../../model/queries';
import { outlineStability } from '../outline-check';
import { type SelfTestContext, tick } from './context';

export async function servicesWifi(ctx: SelfTestContext): Promise<void> {
  const { app, doc, click, q, check, drawnProblems } = ctx;
  // ------------------------------------------------ services and Wi-Fi: the Services card, Add service…, Wireless access, badges, both themes
  {
    const html = doc.documentElement;
    const before = html.getAttribute('data-theme');
    const rgb = (x: string): number[] => {
      const m = /rgba?\(([^)]+)\)/.exec(x);
      return m ? m[1].split(',').map((y) => parseFloat(y)) : [0, 0, 0, 0];
    };
    const hex = (v: number[]): string => '#' + v.slice(0, 3).map((x) => Math.round(x).toString(16).padStart(2, '0')).join('');
    const seenBg = (el: HTMLElement): string => {
      const layers: number[][] = [];
      for (let e: HTMLElement | null = el; e; e = e.parentElement) {
        const b = rgb(doc.defaultView!.getComputedStyle(e).backgroundColor);
        const a = b.length > 3 ? b[3] : 1;
        if (a > 0) layers.push([b[0], b[1], b[2], a]);
        if (a >= 1) break;
      }
      let seen = [255, 255, 255];
      for (const l of layers.reverse()) seen = seen.map((v, i) => l[i] * l[3] + v * (1 - l[3]));
      return hex(seen);
    };
    for (const theme of ['light', 'dark']) {
      html.setAttribute('data-theme', theme);
      app.loadExampleNamed('enterprise-campus.yaml');
      app.setView('physical');
      await tick(20);
      app.select('device:srv');
      click('[data-tab="edit"]');
      await tick(20);
      const side = q('#side-body') as HTMLElement;
      const add = side.querySelector('select[data-t="add-service"]') as HTMLSelectElement | null;
      const offered = add ? Array.prototype.filter.call(add.options, (o: HTMLOptionElement) => o.value && !o.disabled).map((o: HTMLOptionElement) => o.value) : [];
      const off = add ? Array.prototype.filter.call(add.options, (o: HTMLOptionElement) => o.disabled).map((o: HTMLOptionElement) => o.textContent || '') : [];
      check(
        `${theme}: a server's Services card: a card per service it runs (NTP, AAA, Syslog collector, Monitoring), Add service… offers the rest it may run and lists the others disabled with the reason`,
        ['ntp', 'aaa', 'syslog', 'monitoring'].every((id) => !!side.querySelector(`[data-svc-card="${id}"]`)) && offered.indexOf('proxy') >= 0 && offered.indexOf('ntp') < 0 &&
          off.some((t) => /^Wireless access — /.test(t)) && off.some((t) => /^NAT — /.test(t)),
        `offered ${offered.join(',')}; off ${off.join(' | ').slice(0, 200)}`,
      );
      const secret = side.querySelector('[data-svc-card="aaa"] input[data-p*="secret"]') as HTMLInputElement | null;
      check(`${theme}: the AAA card's shared secret shows its placeholder`, !!secret && secret.value === '<radius-secret>', secret ? secret.value : 'no field');
      const svcEls = Array.prototype.slice.call(side.querySelectorAll('[data-group="netservices"] .svc-name, [data-group="netservices"] label, [data-group="netservices"] .help')) as HTMLElement[];
      const low = svcEls.map((el) => [el, contrast(hex(rgb(doc.defaultView!.getComputedStyle(el).color)), seenBg(el))] as [HTMLElement, number]).filter((x) => x[1] < 4.5);
      check(`${theme}: the Services card's names, labels and help are readable (AA)`, svcEls.length > 0 && !low.length, low.slice(0, 3).map((x) => `${(x[0].textContent || '').slice(0, 30)}: ${x[1].toFixed(2)}`).join('; '));
      const node = q('#viewport g.device[data-ref="device:srv"]');
      const tip = node ? node.querySelector('title') : null;
      const nodeText = node ? Array.prototype.map.call(node.querySelectorAll('text'), (e: Element) => e.textContent || '').join('|') : '';
      check(`${theme}: srv's badge line says three services and how many more; its tooltip names them all`, /DHCP · DNS · NTP \+3/.test(nodeText) && !!tip && /Monitoring/.test(tip.textContent || ''), nodeText + ' / ' + (tip ? tip.textContent : 'no tooltip'));
      app.select('device:ap1');
      await tick(20);
      const wcard = side.querySelector('[data-svc-card="wireless"]') as HTMLElement | null;
      const nets = wcard ? wcard.querySelectorAll('.wifi-card').length : 0;
      check(
        `${theme}: an access point's Wi-Fi networks (built in, no switch): a card per Wi-Fi network with its VLAN and its clients; the controller`,
        !!wcard && nets === 2 && /Built in/.test((side.querySelector('[data-cat="wireless"]') || side).textContent || '') && !side.querySelector('[data-act="remove-service"][data-svc="wireless"]') && /w-laptop1/.test(wcard.textContent || '') && !!wcard.querySelector('[data-p*="controller"]'),
        wcard ? (wcard.textContent || '').slice(0, 200) : 'no card',
      );
      const drawn = Array.prototype.map.call(doc.querySelectorAll('#viewport text'), (e: Element) => e.textContent || '').join('|');
      check(`${theme}: the radio's end of a wireless connection says its SSID and VLAN`, /SSID “Campus-Guest”/.test(drawn), drawn.slice(0, 200));
      const probs = drawnProblems();
      check(`${theme}: enterprise-campus example, measured in the browser: nothing overlaps`, !probs.length, probs.slice(0, 3).join('; '));
    }
    if (before === null) html.removeAttribute('data-theme');
    else html.setAttribute('data-theme', before);
    await tick(20);
    // Add service… on a router: the empty block with its errors; one undo removes it
    app.loadExampleNamed('multi-ssid-ap.yaml');
    await tick(20);
    app.select('device:guest-gw');
    click('[data-tab="edit"]');
    await tick(20);
    const y0 = app.exportText();
    const add = q('#side-body select[data-t="add-service"]') as HTMLSelectElement | null;
    if (add) {
      add.value = 'ntp';
      add.dispatchEvent(new Event('change', { bubbles: true }));
    }
    await tick(30);
    const added = /guest-gw[\s\S]*?ntp:/.test(app.exportText()) && !!q('#side-body [data-svc-card="ntp"]') && /needs a stratum or an upstream server/.test(q('#side-body')!.textContent || '');
    click('#btn-undo');
    await tick(30);
    check('Add service… writes the service with nothing chosen (its required fields are errors) and one undo takes it back', added && app.exportText() === y0);
    // Find by SSID
    const hits = search(app.session!.model, 'Guest', 200);
    check('Find lists a Wi-Fi network by its SSID (its access point)', hits.some((h) => h.ref === 'device:ap1' && /Wi-Fi network/.test(h.kind)), hits.map((h) => h.kind + ':' + h.ref).join(', '));
    app.mdoc!.markSaved();
  }

  // ------------------------------------------------ the Objects list: folding moves no section heading, both themes
  {
    const html = doc.documentElement;
    const before = html.getAttribute('data-theme');
    for (const theme of ['light', 'dark']) {
      html.setAttribute('data-theme', theme);
      const why = await outlineStability(app, doc);
      check(`${theme}: Objects list: folding and unfolding a section (empty, populated, with a problem badge; by a click and by the keyboard; all at once) moves no heading; focus stays on it and takes no room`, !why.length, why.slice(0, 4).join('; ') + ` [workspace ${app.workspace()}, active ${doc.activeElement ? doc.activeElement.tagName + '#' + doc.activeElement.id : ''}]`);
      app.mdoc!.markSaved();
    }
    if (before === null) html.removeAttribute('data-theme');
    else html.setAttribute('data-theme', before);
  }
}
