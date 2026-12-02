// Self-test section "doc-links" (src/app/selftest.ts runs it; "#selftest=doc-links" runs it alone).
import { type SelfTestContext, tick } from './context';

export async function docLinks(ctx: SelfTestContext): Promise<void> {
  const { app, doc, check, q } = ctx;
  // ------------------------------------------------ documentation links (doc:)
  {
    app.loadText(
      [
        'netatlas: 1',
        'doc_base: file:///srv/netdocs',
        'devices:',
        '  - {id: a, type: router, doc: runbooks/a.pdf, interfaces: [{id: e0, ip: 10.0.0.1/24}]}',
        '  - {id: b, type: router, doc: "javascript:alert(1)", interfaces: [{id: e0, ip: 10.0.0.2/24}]}',
        'links:',
        '  - {id: l1, a: "a:e0", b: "b:e0", doc: "https:' + '//wiki.example/l1"}',
      ].join('\n'),
      'doc-links.yaml',
      'file',
    );
    app.setView('physical');
    await tick(30);
    const icons = Array.from(doc.querySelectorAll('#viewport .doc-link'));
    const of = (ref: string): Element | undefined => icons.find((e) => e.getAttribute('data-doc-of') === ref);
    check('doc: a link icon for the device and the cable; none for a refused link', !!of('device:a') && !!of('link:l1') && !of('device:b'), icons.map((e) => e.getAttribute('data-doc-of')).join());
    check('… the icons carry the URL as data only: nothing on screen has an href', !doc.querySelector('#viewport [href]') && !!of('device:a') && of('device:a')!.getAttribute('data-doc') === 'file:///srv/netdocs/runbooks/a.pdf');
    const win = doc.defaultView as Window;
    const origOpen = win.open;
    const opened: Array<[string, string, string]> = [];
    (win as unknown as { open: (u?: string, t?: string, f?: string) => null }).open = (u?: string, t?: string, f?: string) => {
      opened.push([String(u), String(t), String(f)]);
      return null;
    };
    try {
      const icon = of('link:l1');
      const box = icon ? (icon.querySelector('.doc-box') as Element) : null;
      if (box) {
        const r = box.getBoundingClientRect();
        const at = { bubbles: true, cancelable: true, button: 0, pointerId: 21, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
        box.dispatchEvent(new PointerEvent('pointermove', at));
        const tip = q('#tooltip') as HTMLElement;
        check('… the pointer over the icon shows the configured URL', !!tip && !tip.hidden && Array.prototype.some.call(tip.children, (l: Element) => l.textContent === 'https:' + '//wiki.example/l1'), tip ? tip.textContent || '' : '');
        box.dispatchEvent(new PointerEvent('pointerdown', at));
        box.dispatchEvent(new PointerEvent('pointerup', at));
        await tick();
      }
      check('… a click on the icon opens the link in a new tab, without opener or referrer', opened.length === 1 && opened[0][0] === 'https:' + '//wiki.example/l1' && opened[0][1] === '_blank' && /noopener/.test(opened[0][2]) && /noreferrer/.test(opened[0][2]), JSON.stringify(opened));
      check('… and selects nothing', !app.session!.state.selected, String(app.session!.state.selected));
      check('… a refused URL is never opened', !app.openDocLink('javascript:alert(1)') && !app.openDocLink('data:text/html,x') && opened.length === 1);
    } finally {
      win.open = origOpen;
    }
    const svg = app.exportSvg();
    check('… the SVG export makes each icon a hyperlink to its URL', svg.indexOf('href="file:///srv/netdocs/runbooks/a.pdf"') >= 0 && svg.indexOf('href="https:' + '//wiki.example/l1"') >= 0 && !/href="javascript:/i.test(svg));
    app.mdoc!.markSaved();
  }
  // ------------------------------------------------ the Documentation link in the Edit tab: in Identity, never folded
  {
    app.loadText(
      [
        'netatlas: 1',
        'doc_base: file:///srv/netdocs',
        'groups:',
        '  - {id: g1, doc: "https:' + '//wiki.example/g1"}',
        'devices:',
        '  - {id: a, type: router, group: g1, doc: runbooks/a.pdf, interfaces: [{id: e0, ip: 10.0.0.1/24}, {id: e1}]}',
        '  - {id: b, type: router, doc: "javascript:alert(1)", interfaces: [{id: e0, ip: 10.0.0.2/24}]}',
        '  - {id: c, type: switch, interfaces: [{id: p1}]}',
        'links:',
        '  - {id: l1, a: "a:e0", b: "b:e0", doc: "https:' + '//wiki.example/l1"}',
        'networks:',
        '  - {id: n1, cidr: 10.0.0.0/24, doc: "https:' + '//wiki.example/n1"}',
        'relations:',
        '  - {id: r1, protocol: ospf, endpoints: [a, b], doc: "https:' + '//wiki.example/r1"}',
        'interconnects:',
        '  - {id: x1, topology: point_to_point, technology: {name: RS-485}, endpoints: [{port: "a:e1"}, {port: "c:p1"}], doc: "https:' + '//wiki.example/x1"}',
      ].join('\n'),
      'doc-fields.yaml',
      'file',
    );
    await tick(30);
    const body = q('#side-body') as HTMLElement;
    // what the Edit tab shows of an object's link, right after selecting it, without opening or scrolling anything
    const look = async (ref: string): Promise<{ ok: boolean; open: boolean; head: HTMLElement | null; why: string }> => {
      app.select(ref);
      app.showTab('edit');
      await tick();
      body.scrollTop = 0;
      const inp = body.querySelector('[data-p$=\'"doc"]\']') as HTMLInputElement | null;
      const f = inp ? (inp.closest('.field') as HTMLElement) : null;
      const br = body.getBoundingClientRect();
      const r = f ? f.getBoundingClientRect() : null;
      const grp = f ? f.closest('[data-group]') : null;
      const folded = !!(inp && inp.closest('details:not([open])'));
      const label = f ? (f.querySelector('label') as HTMLElement | null) : null;
      const ok = !!inp && !folded && !!grp && grp.getAttribute('data-group') === 'identity' && grp.tagName === 'SECTION' && !!r && r.height > 0 && r.top >= br.top && r.bottom <= br.bottom && !!label && /^Documentation link/.test(label.textContent || '');
      const head = body.querySelector('.insp-head [data-act="open-doc"]') as HTMLElement | null;
      return { ok, open: !!(f && f.querySelector('[data-act="open-doc"]')), head, why: `${ref}: ${grp ? grp.getAttribute('data-group') : 'no field'} folded=${folded} ${r ? Math.round(r.top - br.top) + '..' + Math.round(r.bottom - br.top) + '/' + Math.round(br.height) : ''}` };
    };
    const kinds: Array<[string, string]> = [['device:a', 'device'], ['link:l1', 'link'], ['network:n1', 'network'], ['relation:r1', 'relation'], ['interconnect:x1', 'interconnect'], ['group:g1', 'group']];
    for (const [ref, kind] of kinds) {
      const x = await look(ref);
      check(`Edit: ${kind === 'interconnect' ? 'an' : 'a'} ${kind}'s Documentation link is in its Identity section, visible without opening or scrolling anything; with a link, its Open ↗ and the header's "Open documentation"`, x.ok && x.open && !!x.head && /^Open documentation/.test(x.head.textContent || ''), x.why + ` open=${x.open} head=${x.head ? x.head.textContent : '-'}`);
    }
    const notes = body.querySelector('[data-group="notes"]');
    check('… Notes holds the description only', !!notes && !notes.querySelector('[data-p$=\'"doc"]\']'), notes ? notes.textContent || '' : 'no Notes');
    const none = await look('device:c');
    check('… an object without a link shows the empty field, and no open action', none.ok && !none.open && !none.head, none.why);
    const refused = await look('device:b');
    check('… a refused link (javascript:) is shown as text in the field, and nothing offers to open it', refused.ok && !refused.open && !refused.head && (body.querySelector('[data-p$=\'"doc"]\']') as HTMLInputElement).value === 'javascript:alert(1)', refused.why);
    const win = doc.defaultView as Window;
    const origOpen = win.open;
    const opened: string[] = [];
    (win as unknown as { open: (u?: string, t?: string, f?: string) => null }).open = (u?: string, t?: string, f?: string) => {
      opened.push(`${u} ${t} ${f}`);
      return null;
    };
    try {
      const x = await look('device:a');
      // scrolled to the end of the form: the header's action still opens the link resolved from the model
      body.scrollTop = body.scrollHeight;
      // the path a person takes: a [data-act] button acts on pointerdown (app.ts)
      if (x.head) x.head.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 }));
      await tick();
      check('… the header\'s "Open documentation" opens the link, resolved against doc_base, in a new tab without opener', opened.length === 1 && /^file:\/\/\/srv\/netdocs\/runbooks\/a\.pdf _blank .*noopener/.test(opened[0]), opened.join(' | '));
      // the button carries the key, never the URL: a changed attribute cannot redirect it
      const y = await look('link:l1');
      if (y.head) {
        y.head.setAttribute('data-doc-p', JSON.stringify(['devices', 1, 'doc']));
        y.head.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 }));
        await tick();
      }
      check('… a tampered button opens nothing that is not an allowed link of the model', opened.length === 1, opened.join(' | '));
    } finally {
      win.open = origOpen;
    }
    app.mdoc!.markSaved();
  }
}
