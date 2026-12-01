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
}
